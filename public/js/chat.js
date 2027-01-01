// The room's chat, shared by the guest page and the deck. Messages are always shown as text,
// never as HTML, and the list only follows new messages while the reader is at the bottom.

import { attachMentionComplete, mentionParts, renderMentionParts } from "./mentions.js";
import { nameTone } from "./name-tone.js";

export { nameTone };

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s)+$/u;
const MAX_BIG_EMOJI_LENGTH = 16;

/** True for short messages made only of emoji; those are shown large. */
export function isEmojiOnly(text) {
  return text.length <= MAX_BIG_EMOJI_LENGTH && EMOJI_ONLY.test(text);
}

// How close to the bottom (in pixels) still counts as "reading the latest".
const FOLLOW_THRESHOLD_PX = 48;

/**
 * @param {{
 *   list: HTMLOListElement, empty: HTMLElement, form: HTMLFormElement, input: HTMLInputElement,
 *   status: HTMLElement, postUrl: string, mySeatId: () => string | null,
 *   deleteUrl?: (id: string) => string,
 *   didntGetUrl: (id: string) => string,
 *   didntGetLabel?: string,
 *   showNewMention?: boolean,
 *   isVisible?: () => boolean,
 * }} parts
 */
// canDelete is checked on every render, for viewers whose power to delete comes and goes (co-hosts).
// people: who is in the room now, for @mention suggestions and colours.
// didntGetUrl: where a tap on a banter line goes: to the host for review or, for the host, to retire it.
// showNewMention: on opening the page, bring the latest message that mentions you into view, once.
// isVisible: whether the chat is on screen; until it is, that new mention waits.
export function attachChat({ list, empty, form, input, status, postUrl, mySeatId, deleteUrl, didntGetUrl, didntGetLabel = "Didn't get it", canDelete = () => true, people = () => [], showNewMention = false, isVisible = () => true, renderPoll = null }) {
  let mentionChecked = !showNewMention;
  // Lines this page told the host about; the others in the room still have their say.
  const reportedLines = new Set();
  let latestMessages = [];
  attachMentionComplete({ input, people: () => people().filter((person) => person.seatId !== mySeatId()) });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return input.focus();
    send(text, { clearInput: true });
  });

  form.querySelector(".chat-quick")?.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-emoji]");
    if (button) send(button.dataset.emoji, { clearInput: false });
  });

  async function send(text, { clearInput }) {
    const sendButton = form.querySelector("button[type=submit]");
    sendButton.disabled = true;
    try {
      const response = await fetch(postUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) return showStatus(body.error ?? "That message didn't send. Try again.");
      if (clearInput) input.value = "";
      status.hidden = true;
    } catch (error) {
      console.error(error);
      showStatus("That message didn't send. Check your connection.");
    } finally {
      sendButton.disabled = false;
    }
  }

  if (deleteUrl) {
    list.addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-message-id]");
      if (!button) return;
      button.disabled = true;
      try {
        const response = await fetch(deleteUrl(button.dataset.messageId), { method: "DELETE" });
        if (!response.ok && response.status !== 404) throw new Error(`Delete failed with ${response.status}`);
      } catch (error) {
        console.error(error);
        button.disabled = false;
      }
    });
  }

  list.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-banter-id]");
    if (!button) return;
    button.disabled = true;
    try {
      const response = await fetch(didntGetUrl(button.dataset.banterId), { method: "POST" });
      if (!response.ok) throw new Error(`"Didn't get it" failed with ${response.status}`);
      reportedLines.add(latestMessages.find(({ id }) => id === button.dataset.banterId)?.line);
      renderChat(latestMessages);
    } catch (error) {
      console.error(error);
      button.disabled = false;
      showStatus("That didn't go through. Try again.");
    }
  });

  function showStatus(text) {
    status.textContent = text;
    status.dataset.tone = "error";
    status.hidden = false;
  }

  /** @param {Array<{id: string, seatId: string, name: string, text: string, at: number}>} messages */
  function renderChat(messages) {
    latestMessages = messages;
    const following = list.scrollHeight - list.scrollTop - list.clientHeight < FOLLOW_THRESHOLD_PX;
    empty.hidden = messages.length > 0;
    list.hidden = messages.length === 0;
    const deletable = Boolean(deleteUrl) && canDelete();
    const known = knownPeople(people(), messages);
    list.replaceChildren(
      ...messages.map((message) =>
        (message.kind === "poll" || message.kind === "quiz") && renderPoll ? renderPoll(message) : renderMessage(message, message.seatId === mySeatId(), deletable, known, mySeatId(), { reportedLines, didntGetLabel }),
      ),
    );
    if (following) list.scrollTop = list.scrollHeight;
    // Wait until this seat is known, or nothing can be marked as mentioning it.
    if (!mentionChecked && mySeatId() && isVisible()) {
      mentionChecked = true;
      showLatestMention(list);
    }
  }
  return renderChat;
}

const SEEN_MENTION_KEY = "jammingtunes.seen-mention";

/** The newest message that mentions you, unless this device has already shown it. */
export function unseenMention(list) {
  const latest = [...list.querySelectorAll(".chat-item.is-mentioned")].at(-1);
  return latest && readSeenMention() !== latest.dataset.messageId ? latest : null;
}

// Brings the newest mention of you this device hasn't shown yet into view: the chat list scrolls to
// it, then the page does, since on a phone the chat sits below the fold. It pulses once on screen.
function showLatestMention(list) {
  const latest = unseenMention(list);
  if (!latest) return;
  saveSeenMention(latest.dataset.messageId);

  bringIntoView(list, latest);
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    latest.classList.add("is-arriving");
  }, { threshold: 0.9 });
  observer.observe(latest);
}

/** Centres a chat item: first inside the chat's own scroll, then on the page. */
function bringIntoView(list, item) {
  list.scrollTop += item.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - item.offsetHeight) / 2;
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  item.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
}

function readSeenMention() {
  try {
    return localStorage.getItem(SEEN_MENTION_KEY);
  } catch (error) {
    console.warn("Could not read the last shown mention:", error);
    return null;
  }
}

function saveSeenMention(messageId) {
  try {
    localStorage.setItem(SEEN_MENTION_KEY, messageId);
  } catch (error) {
    console.warn("Could not remember the shown mention:", error);
  }
}

// Everyone a mention could name: who's here now, plus whoever wrote in chat and has since left.
export function knownPeople(online, messages) {
  const bySeat = new Map(messages.map((message) => [message.seatId, { seatId: message.seatId, name: message.name }]));
  for (const person of online) bySeat.set(person.seatId, person);
  return [...bySeat.values()];
}

/** A shout-out's text, with the person's name in their chat colour. */
export function shoutOutParts(message) {
  if (!message.text.startsWith(message.name)) return [document.createTextNode(message.text)];
  return [
    Object.assign(document.createElement("span"), { className: `chat-name ${nameTone(message.seatId)}`, textContent: message.name }),
    document.createTextNode(message.text.slice(message.name.length)),
  ];
}

function renderShoutOut(message, { reportedLines, didntGetLabel }) {
  const item = document.createElement("li");
  item.className = message.kind === "banter" ? "chat-item is-banter" : "chat-item is-shout-out";
  item.dataset.messageId = message.id;
  const time = Object.assign(document.createElement("time"), {
    className: "chat-time",
    dateTime: new Date(message.at).toISOString(),
    textContent: timeFormat.format(message.at),
  });
  const text = Object.assign(document.createElement("span"), { className: "chat-text" });
  text.append(...shoutOutParts(message));
  item.append(time, text);
  // Banter from before lines could be retired doesn't say which line it was.
  if (message.isRetired) item.append(banterNote("Won't come back"));
  else if (reportedLines.has(message.line)) item.append(banterNote("Sent to the host"));
  else if (message.line) item.append(didntGetButton(message, didntGetLabel));
  return item;
}

function didntGetButton({ id, text }, label) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button chat-didnt-get", textContent: label });
  button.dataset.banterId = id;
  button.setAttribute("aria-label", `${label}: ${text}`);
  return button;
}

function banterNote(textContent) {
  return Object.assign(document.createElement("span"), { className: "chat-banter-note", textContent });
}

function renderMessage(message, mine, deletable, known, mySeatId, banter) {
  // A poll's result reads like any other room announcement.
  if (["shout-out", "banter", "poll-result"].includes(message.kind)) return renderShoutOut(message, banter);
  const item = document.createElement("li");
  const parts = mentionParts(message.text, known);
  const text = Object.assign(document.createElement("span"), { className: "chat-text" });
  text.append(...renderMentionParts(parts));
  const mentionsMe = !mine && parts.some((part) => typeof part !== "string" && part.seatId === mySeatId);
  item.className = ["chat-item", mine && "is-mine", mentionsMe && "is-mentioned", isEmojiOnly(message.text) && "is-emoji"].filter(Boolean).join(" ");
  item.dataset.messageId = message.id;
  const name = Object.assign(document.createElement("span"), {
    className: `chat-name ${nameTone(message.seatId)}`,
    textContent: mine ? "You" : message.name,
  });
  const time = Object.assign(document.createElement("time"), {
    className: "chat-time",
    dateTime: new Date(message.at).toISOString(),
    textContent: timeFormat.format(message.at),
  });
  item.append(time, name, text);
  if (deletable) {
    const remove = Object.assign(document.createElement("button"), {
      type: "button",
      className: "text-button chat-delete",
      textContent: "Delete",
    });
    remove.dataset.messageId = message.id;
    remove.setAttribute("aria-label", `Delete ${message.name}'s message`);
    item.append(remove);
  }
  return item;
}
