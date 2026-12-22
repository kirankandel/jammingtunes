// The card for a poll or question: tap an option, see how the room voted or whether you were
// right. The clicks are handled in polls.js, which the data attributes here are for.
import { lettered, optionLetter, sharePercent, summarisePoll } from "./poll-summary.js";

const ICONS = { right: "M4 10.5l4 4 8-9", wrong: "M5 5l10 10M15 5L5 15" };

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** @param {{ canClose: boolean }} viewer */
export function pollCard(poll, { canClose }) {
  const isQuestion = poll.kind === "question";
  const card = element("div", ["poll", isQuestion && "is-question", poll.closed && "is-closed"]);
  const options = element("ol", ["poll-options"]);
  const top = Math.max(...poll.options.map((option) => option.votes ?? 0));
  options.append(...poll.options.map((option, index) => optionRow(poll, option, index, top)));
  card.append(element("p", ["poll-question"], poll.question), options, ...(isQuestion ? questionNotes(poll) : pollNotes(poll)), facts(poll), cardActions(poll, canClose ? (isQuestion ? "Close question" : "Close poll") : null));
  return card;
}

export function optionRow(poll, option, index, top) {
  const isQuestion = poll.kind === "question";
  const chosen = poll.myVote === index;
  const right = poll.answer?.option === index;
  const wrong = chosen && poll.answer !== null && !right;
  const winner = !isQuestion && poll.closed && top > 0 && option.votes === top;
  // An open question's votes would give the answer away, so the server leaves them out.
  const percent = option.votes === null ? null : `${sharePercent(option.votes, poll.totalVotes)}%`;

  const button = element("button", ["poll-option", chosen && "is-chosen", right && "is-right", wrong && "is-wrong", winner && "is-winner"]);
  button.type = "button";
  button.disabled = !poll.canVote;
  button.dataset.pollVote = poll.id;
  button.dataset.option = String(index);
  button.setAttribute("aria-pressed", String(chosen));
  const name = isQuestion ? lettered(poll, index) : option.text;
  button.setAttribute("aria-label", [name, percent, chosen && (isQuestion ? "your answer" : "your vote"), right && "correct", wrong && "wrong"].filter(Boolean).join(", "));

  if (isQuestion) button.append(element("span", ["poll-letter"], optionLetter(index)));
  button.append(element("span", ["poll-option-text"], option.text));
  if (percent !== null) {
    button.style.setProperty("--share", percent);
    button.append(element("span", ["poll-count"], percent));
  }
  if (right || wrong) button.append(icon(right ? "right" : "wrong"));

  const row = document.createElement("li");
  row.append(button);
  return row;
}

function pollNotes(poll) {
  const mine = poll.myVote === null ? null : `You voted for ${poll.options[poll.myVote].text}.`;
  if (poll.closed) return [note([`${summarisePoll(poll)}.`, mine].filter(Boolean).join(" "))];
  return mine ? [note(`${mine} Tap another to change it.`)] : [];
}

function questionNotes(poll) {
  if (!poll.answer) return [note(waitingNote(poll))];
  const { option, explanation } = poll.answer;
  return [verdict(poll, option), ...(explanation ? [note(explanation)] : [])];
}

function waitingNote(poll) {
  if (poll.canVote) return "Your first answer is final.";
  return poll.myVote === null ? "You asked this. The answer shows here when it closes." : "Answered. The result shows here when it closes.";
}

export function verdict(poll, right) {
  if (poll.myVote === null) return element("p", ["poll-verdict"], `The answer was ${lettered(poll, right)}`);
  const result = poll.myVote === right ? "right" : "wrong";
  const line = element("p", ["poll-verdict"]);
  line.dataset.result = result;
  line.append(icon(result), element("span", [], result === "right" ? "That's right" : `Not quite, it's ${lettered(poll, right)}`));
  return line;
}

function facts(poll) {
  const votes = poll.kind === "question" ? `${poll.totalVotes} answered` : poll.totalVotes === 1 ? "1 vote" : `${poll.totalVotes} votes`;
  const state = poll.closed ? "Closed" : poll.closesAt ? `Closes at ${timeFormat.format(poll.closesAt)}` : "Open until the host closes it";
  const line = element("p", ["poll-footer"]);
  line.append(element("span", [], votes), element("span", [], state));
  return line;
}

/** @param {string | null} closeLabel  null when this person can't close it */
export function cardActions(poll, closeLabel) {
  const group = element("div", ["poll-actions"]);
  const copy = textButton("Copy link");
  copy.dataset.pollCopy = poll.id;
  group.append(copy);
  if (!poll.closed && closeLabel) {
    const close = textButton(closeLabel);
    close.dataset.pollClose = poll.id;
    group.append(close);
  }
  return group;
}

export const note = (text) => element("p", ["poll-note"], text);

function textButton(text) {
  const button = element("button", ["text-button"], text);
  button.type = "button";
  return button;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", "poll-icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

export function element(tag, classes, text = "") {
  return Object.assign(document.createElement(tag), { className: classes.filter(Boolean).join(" "), textContent: text });
}
