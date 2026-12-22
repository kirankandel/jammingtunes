// Polls and questions (a question is a poll with a right answer): voting, closing, links, and the
// form that starts one. On the deck a poll's chat message is a card with live bars; the guest page
// has a section of its own (poll-section.js), so its chat only points there. Chat redraws its list on every message, and votes arrive on their
// own, so the latest poll state is kept here and each card is filled from it either way.
import { nameTone } from "./chat.js";
import { copyLink } from "./invite.js";
import { optionLetter } from "./poll-summary.js";

// Mirrors server/polls.ts; the server checks them again.
const MAX_QUESTION_LENGTH = 120;
const MAX_OPTION_LENGTH = 60;
const MAX_EXPLANATION_LENGTH = 200;
const MAX_OPTIONS = 4;
const DURATIONS = [
  { label: "2 minutes", value: "2" },
  { label: "5 minutes", value: "5" },
  { label: "10 minutes", value: "10" },
  { label: "Until closed", value: "" },
];

const COPIED_FOR_MS = 2000;

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * @param {{
 *   startUrl: string,
 *   voteUrl: (pollId: string) => string,
 *   closeUrl: (pollId: string) => string,
 *   linkBase: () => string,
 *   canClose?: () => boolean,
 *   mySeatId: () => string | null,
 *   onError: (message: string) => void,
 *   pinned?: HTMLElement | null,
 *   onOpen?: ((pollId: string) => void) | null,
 * }} options  linkBase: this app's address as other people's phones can open it. pinned: where the open poll stays in view (the deck), so it doesn't scroll away. onOpen: goes to the poll where it's shown outside chat; chat then has one line and an Open button.
 */
export function attachPolls({ startUrl, voteUrl, closeUrl, linkBase, canClose = () => false, mySeatId, onError, pinned = null, onOpen = null }) {
  /** @type {Map<string, any>} */
  let polls = new Map();
  let form = null;

  document.addEventListener("click", (event) => {
    const vote = event.target.closest("button[data-poll-vote]");
    if (vote) return send(voteUrl(vote.dataset.pollVote), { option: Number(vote.dataset.option) }, vote);
    const close = event.target.closest("button[data-poll-close]");
    if (close) return send(closeUrl(close.dataset.pollClose), null, close);
    const copy = event.target.closest("button[data-poll-copy]");
    if (copy) return copyPollLink(copy);
    const open = event.target.closest("button[data-poll-open]");
    if (open) onOpen?.(open.dataset.pollOpen);
  });

  // The link leaves out the session code: it leads to the poll, but doesn't let anyone in.
  async function copyPollLink(button) {
    if (!(await copyLink(`${linkBase()}/#poll=${encodeURIComponent(button.dataset.pollCopy)}`))) return;
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy link"), COPIED_FOR_MS);
  }

  // Marked busy rather than disabled: a disabled button would drop keyboard focus.
  async function send(url, body, button) {
    if (button.ariaBusy === "true") return;
    button.ariaBusy = "true";
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "That didn't go through.");
    } catch (error) {
      console.error(error);
      onError(error instanceof Error ? error.message : "That didn't go through.");
    } finally {
      button.ariaBusy = null;
    }
  }

  /** The chat item for a poll message; filled again whenever the poll changes. */
  function renderPollMessage(message) {
    const item = document.createElement("li");
    item.className = "chat-item is-poll";
    item.dataset.messageId = message.id;
    item.dataset.pollId = message.pollId;
    item.dataset.seatId = message.seatId;
    item.dataset.name = message.name;
    item.dataset.question = message.text;
    item.dataset.at = String(message.at);
    fill(item);
    return item;
  }

  function fill(item) {
    const poll = polls.get(item.dataset.pollId);
    const mine = item.dataset.seatId === mySeatId();
    const time = Object.assign(document.createElement("time"), {
      className: "chat-time",
      dateTime: new Date(Number(item.dataset.at)).toISOString(),
      textContent: timeFormat.format(Number(item.dataset.at)),
    });
    const name = Object.assign(document.createElement("span"), { className: `chat-name ${nameTone(item.dataset.seatId)}`, textContent: mine ? "You" : item.dataset.name });
    if (onOpen) return item.replaceChildren(time, name, ...pointer(item.dataset.question, poll));
    const label = Object.assign(document.createElement("span"), { className: "poll-label", textContent: poll?.kind === "question" ? "asked a question" : "asked the room" });
    item.replaceChildren(time, name, label, pollBody(poll));
  }

  function pointer(question, poll) {
    const text = Object.assign(document.createElement("span"), { className: "chat-text", textContent: `asked: ${question}` });
    if (!poll) return [text];
    const open = Object.assign(document.createElement("button"), { type: "button", className: "text-button poll-open", textContent: "Open" });
    open.dataset.pollOpen = poll.id;
    open.setAttribute("aria-label", `Open “${question}”`);
    return [text, open];
  }

  function pollBody(poll) {
    if (!poll) return Object.assign(document.createElement("p"), { className: "poll-gone", textContent: "This has been cleared." });
    // Where the open poll is pinned, one card is enough; the full one comes back here once it closes.
    if (pinned && !poll.closed) return Object.assign(document.createElement("p"), { className: "poll-gone", textContent: `“${poll.question}” is pinned above while it's open.` });
    return deckCard(poll);
  }

  function deckCard(poll) {
    const card = document.createElement("div");
    card.className = ["poll", poll.closed && "is-closed", poll.kind === "question" && "is-question"].filter(Boolean).join(" ");
    const question = Object.assign(document.createElement("p"), { className: "poll-question", textContent: poll.question });
    const options = document.createElement("ol");
    options.className = "poll-options";
    const top = Math.max(...poll.options.map((option) => option.votes));
    options.append(...poll.options.map((option, index) => (poll.kind === "question" ? answerRow(poll, option, index) : optionRow(poll, option, index, top))));
    card.append(question, options, ...(poll.kind === "question" ? verdict(poll) : []), footer(poll));
    return card;
  }

  function optionRow(poll, option, index, top) {
    const row = document.createElement("li");
    const chosen = poll.myVote === index;
    const button = document.createElement("button");
    button.type = "button";
    button.className = ["poll-option", chosen && "is-chosen", poll.closed && top > 0 && option.votes === top && "is-winner"].filter(Boolean).join(" ");
    button.disabled = poll.closed;
    button.dataset.pollVote = poll.id;
    button.dataset.option = String(index);
    button.setAttribute("aria-pressed", String(chosen));
    const share = poll.totalVotes === 0 ? 0 : Math.round((option.votes / poll.totalVotes) * 100);
    button.style.setProperty("--share", `${share}%`);
    const votes = option.votes === 1 ? "1 vote" : `${option.votes} votes`;
    button.setAttribute("aria-label", `${option.text}, ${votes}${chosen ? ", your vote" : ""}`);
    button.append(
      Object.assign(document.createElement("span"), { className: "poll-option-text", textContent: option.text }),
      Object.assign(document.createElement("span"), { className: "poll-count", textContent: String(option.votes) }),
    );
    row.append(button);
    return row;
  }

  // A question's option, like a paper quiz: a circle to fill in and a letter to call out.
  function answerRow(poll, option, index) {
    const row = document.createElement("li");
    const letter = optionLetter(index);
    const chosen = poll.myVote === index;
    const right = poll.answer?.option === index;
    const wrong = chosen && poll.answer !== null && !right;
    const button = document.createElement("button");
    button.type = "button";
    button.className = ["poll-option", chosen && "is-chosen", right && "is-right", wrong && "is-wrong"].filter(Boolean).join(" ");
    button.disabled = !poll.canVote;
    button.dataset.pollVote = poll.id;
    button.dataset.option = String(index);
    button.setAttribute("aria-pressed", String(chosen));
    button.setAttribute("aria-label", [`${letter}. ${option.text}`, chosen && "your answer", right && "correct", wrong && "wrong", option.votes !== null && `${option.votes} answered`].filter(Boolean).join(", "));
    button.append(
      Object.assign(document.createElement("span"), { className: "poll-circle" }),
      Object.assign(document.createElement("span"), { className: "poll-option-text", textContent: `${letter}. ${option.text}` }),
    );
    if (option.votes !== null) {
      button.style.setProperty("--share", `${poll.totalVotes === 0 ? 0 : Math.round((option.votes / poll.totalVotes) * 100)}%`);
      button.append(Object.assign(document.createElement("span"), { className: "poll-count", textContent: String(option.votes) }));
    }
    row.append(button);
    return row;
  }

  // Under the options: whether this person was right and why, or why they can't answer.
  function verdict(poll) {
    if (!poll.answer) {
      if (poll.canVote) return [];
      const text = poll.myVote === null ? "You asked this. The answer shows here when it closes." : "Answered. The result shows here when it closes.";
      return [Object.assign(document.createElement("p"), { className: "poll-verdict", textContent: text })];
    }
    const { option, explanation } = poll.answer;
    const right = poll.myVote === option;
    const answer = `${optionLetter(option)}. ${poll.options[option].text}`;
    const result = poll.myVote === null ? `The answer is ${answer}.` : right ? "✓ Correct!" : `✗ Not quite, it's ${answer}.`;
    const line = Object.assign(document.createElement("p"), { className: "poll-verdict", textContent: [result, explanation].filter(Boolean).join(" ") });
    if (poll.myVote !== null) line.dataset.result = right ? "right" : "wrong";
    return [line];
  }

  function footer(poll) {
    const line = document.createElement("p");
    line.className = "poll-footer";
    const votes = poll.kind === "question" ? `${poll.totalVotes} answered` : poll.totalVotes === 1 ? "1 vote" : `${poll.totalVotes} votes`;
    const state = poll.closed ? "closed" : poll.closesAt ? `open until ${timeFormat.format(poll.closesAt)}` : "open until the host closes it";
    const copy = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "Copy link" });
    copy.dataset.pollCopy = poll.id;
    line.append(Object.assign(document.createElement("span"), { className: "poll-state", textContent: `${votes} · ${state}` }), copy);
    if (!poll.closed && canClose()) {
      const close = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: poll.kind === "question" ? "Close question" : "Close poll" });
      close.dataset.pollClose = poll.id;
      line.append(close);
    }
    return line;
  }

  /** New poll state from the server: refills every poll card on the page. */
  function update(list) {
    polls = new Map(list.map((poll) => [poll.id, poll]));
    for (const item of document.querySelectorAll(".chat-item.is-poll")) fill(item);
    renderPinned();
  }

  function renderPinned() {
    if (!pinned) return;
    const open = [...polls.values()].find((poll) => !poll.closed);
    pinned.hidden = !open;
    if (!open) return pinned.replaceChildren();
    // The deck may be on a screen the whole room sees, so the host's own answer isn't marked yet.
    pinned.replaceChildren(deckCard({ ...open, answer: null }));
  }

  function hasOpenPoll() {
    return [...polls.values()].some((poll) => !poll.closed);
  }

  function openForm() {
    form ??= buildForm();
    form.dialog.showModal();
    form.question.focus();
  }

  function buildForm() {
    const dialog = document.createElement("dialog");
    dialog.className = "invite app-dialog poll-dialog";
    dialog.setAttribute("aria-labelledby", "poll-dialog-title");
    const element = document.createElement("form");
    element.noValidate = true;
    const title = Object.assign(document.createElement("p"), { className: "invite-title app-dialog-title", id: "poll-dialog-title", textContent: "Ask the room" });
    const kinds = kindSwitch(showKind);
    const question = field("Question", { maxLength: MAX_QUESTION_LENGTH, placeholder: "" });
    const options = Array.from({ length: MAX_OPTIONS }, (_, i) => optionField(i));
    const explanation = field("Why it's right (optional)", { maxLength: MAX_EXPLANATION_LENGTH, placeholder: "Shown once they've answered" });
    const duration = document.createElement("select");
    duration.className = "app-dialog-field";
    duration.append(...DURATIONS.map(({ label, value }) => Object.assign(document.createElement("option"), { textContent: label, value, selected: value === "5" })));
    const durationLabel = labelled("Open for", duration);
    const status = Object.assign(document.createElement("p"), { className: "add-message", hidden: true });
    status.setAttribute("role", "status");
    status.dataset.tone = "error";
    const actions = document.createElement("div");
    actions.className = "app-dialog-actions";
    const cancel = Object.assign(document.createElement("button"), { type: "button", className: "invite-button", textContent: "Cancel" });
    const submit = Object.assign(document.createElement("button"), { type: "submit", className: "invite-button invite-button-primary", textContent: "Start poll" });
    actions.append(cancel, submit);
    element.append(title, kinds.group, question.label, ...options.map((option) => option.row), explanation.label, durationLabel, status, actions);
    dialog.append(element);
    document.body.append(dialog);
    showKind("poll");

    function showKind(kind) {
      element.dataset.kind = kind;
      kinds.select(kind);
      const asksForAnswer = kind === "question";
      question.input.placeholder = asksForAnswer ? "Which band recorded Bohemian Rhapsody?" : "What should we play next?";
      for (const option of options) option.mark.hidden = !asksForAnswer;
      explanation.label.hidden = !asksForAnswer;
      submit.textContent = asksForAnswer ? "Ask question" : "Start poll";
      status.hidden = true;
    }

    // Blank options are left out, so the right one is counted among those that are filled in.
    function readAnswer(filled) {
      const option = filled.findIndex((candidate) => candidate.right.checked);
      if (option === -1) throw new Error("Mark which option is right.");
      return { option, explanation: explanation.input.value };
    }

    cancel.addEventListener("click", () => dialog.close());
    element.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      status.hidden = true;
      try {
        const filled = options.filter((option) => option.input.value.trim());
        const response = await fetch(startUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: question.input.value,
            options: filled.map((option) => option.input.value),
            minutes: duration.value ? Number(duration.value) : null,
            answer: element.dataset.kind === "question" ? readAnswer(filled) : null,
          }),
        });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "The poll didn't start.");
        element.reset();
        duration.value = "5";
        dialog.close();
      } catch (error) {
        console.error(error);
        status.textContent = error instanceof Error ? error.message : "The poll didn't start.";
        status.hidden = false;
        status.scrollIntoView({ block: "nearest" });
      } finally {
        submit.disabled = false;
      }
    });
    return { dialog, question: question.input };
  }

  return { renderPollMessage, update, openForm, hasOpenPoll };
}

function kindSwitch(onChange) {
  const group = Object.assign(document.createElement("div"), { className: "poll-kinds" });
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "What to ask");
  const buttons = [
    ["poll", "Poll"],
    ["question", "Question"],
  ].map(([kind, label]) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: label });
    button.dataset.kind = kind;
    button.addEventListener("click", () => onChange(kind));
    return button;
  });
  group.append(...buttons);
  return { group, select: (kind) => buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.kind === kind))) };
}

// An option's text and, for a question, the mark that says it's the right one.
function optionField(index) {
  const { input, label } = field(`Option ${index + 1}`, { maxLength: MAX_OPTION_LENGTH, placeholder: index < 2 ? "Required" : "Optional" });
  const right = Object.assign(document.createElement("input"), { type: "radio", name: "poll-right-option" });
  const mark = Object.assign(document.createElement("label"), { className: "poll-right-mark" });
  // The guest page's mark is a button that says what a tap will do; the deck's is a plain radio.
  mark.append(
    right,
    Object.assign(document.createElement("span"), { className: "poll-right-todo", textContent: "Mark right" }),
    Object.assign(document.createElement("span"), { className: "poll-right-done", textContent: "Right" }),
  );
  right.setAttribute("aria-label", `Option ${index + 1} is right`);
  const row = Object.assign(document.createElement("div"), { className: "poll-option-field" });
  row.append(label, mark);
  return { input, right, mark, row };
}

function field(text, { maxLength, placeholder }) {
  const input = Object.assign(document.createElement("input"), { className: "app-dialog-field", type: "text", maxLength, placeholder, autocomplete: "off" });
  return { input, label: labelled(text, input) };
}

function labelled(text, control) {
  const label = document.createElement("label");
  label.className = "poll-field";
  label.append(Object.assign(document.createElement("span"), { className: "poll-field-label", textContent: text }), control);
  return label;
}
