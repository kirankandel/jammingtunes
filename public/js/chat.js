// The room's chat, shared by the guest page and the deck. Messages are always shown as text,
// never as HTML, and the list only follows new messages while the reader is at the bottom.

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
// Matches the .name-tone-* colours in components.css.
const NAME_TONES = 6;
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\s)+$/u;
const MAX_BIG_EMOJI_LENGTH = 16;

/** True for short messages made only of emoji; those are shown large. */
export function isEmojiOnly(text) {
  return text.length <= MAX_BIG_EMOJI_LENGTH && EMOJI_ONLY.test(text);
}

/** The same person always gets the same name colour. */
export function nameTone(seatId) {
  let hash = 0;
  for (const char of seatId) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `name-tone-${hash % NAME_TONES}`;
}
// How close to the bottom (in pixels) still counts as "reading the latest".
const FOLLOW_THRESHOLD_PX = 48;

/**
 * @param {{
 *   list: HTMLOListElement, empty: HTMLElement, form: HTMLFormElement, input: HTMLInputElement,
 *   status: HTMLElement, postUrl: string, mySeatId: () => string | null,
 *   deleteUrl?: (id: string) => string,
 * }} parts
 */
// canDelete is checked on every render, for viewers whose power to delete comes and goes (co-hosts).
export function attachChat({ list, empty, form, input, status, postUrl, mySeatId, deleteUrl, canDelete = () => true }) {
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

  function showStatus(text) {
    status.textContent = text;
    status.dataset.tone = "error";
    status.hidden = false;
  }

  /** @param {Array<{id: string, seatId: string, name: string, text: string, at: number}>} messages */
  return function renderChat(messages) {
    const following = list.scrollHeight - list.scrollTop - list.clientHeight < FOLLOW_THRESHOLD_PX;
    empty.hidden = messages.length > 0;
    list.hidden = messages.length === 0;
    const deletable = Boolean(deleteUrl) && canDelete();
    list.replaceChildren(...messages.map((message) => renderMessage(message, message.seatId === mySeatId(), deletable)));
    if (following) list.scrollTop = list.scrollHeight;
  };
}

function renderMessage(message, mine, deletable) {
  const item = document.createElement("li");
  item.className = ["chat-item", mine && "is-mine", isEmojiOnly(message.text) && "is-emoji"].filter(Boolean).join(" ");
  const name = Object.assign(document.createElement("span"), {
    className: `chat-name ${nameTone(message.seatId)}`,
    textContent: mine ? "You" : message.name,
  });
  const text = Object.assign(document.createElement("span"), { className: "chat-text", textContent: message.text });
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
