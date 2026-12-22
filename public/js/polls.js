// Polls and questions (a question is a poll with a right answer): voting, closing, links, and the
// form that starts one. The cards themselves are in the Quiz & polls section (poll-section.js); a
// poll's chat message is one line that opens it there. Chat redraws its list on every message, and
// votes arrive on their own, so the latest poll state is kept here and each line filled either way.
import { nameTone } from "./chat.js";
import { copyLink } from "./invite.js";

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
 *   mySeatId: () => string | null,
 *   onError: (message: string) => void,
 *   onOpen: (pollId: string) => void,
 * }} options  linkBase: this app's address as other people's phones can open it. onOpen: brings the poll into view in the section.
 */
export function attachPolls({ startUrl, voteUrl, closeUrl, linkBase, mySeatId, onError, onOpen }) {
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
    if (open) onOpen(open.dataset.pollOpen);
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
    item.replaceChildren(time, name, ...pointer(item.dataset.question, poll));
  }

  function pointer(question, poll) {
    const text = Object.assign(document.createElement("span"), { className: "chat-text", textContent: `asked: ${question}` });
    if (!poll) return [text];
    const open = Object.assign(document.createElement("button"), { type: "button", className: "text-button poll-open", textContent: "Open" });
    open.dataset.pollOpen = poll.id;
    open.setAttribute("aria-label", `Open “${question}”`);
    return [text, open];
  }

  /** New poll state from the server: refills every poll's line in chat. */
  function update(list) {
    polls = new Map(list.map((poll) => [poll.id, poll]));
    for (const item of document.querySelectorAll(".chat-item.is-poll")) fill(item);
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
  // The mark says what a tap will do, then what it did.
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
