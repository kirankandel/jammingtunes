// The card for a quiz: get ready, one question at a time, then who won. The clicks are handled in
// polls.js, as for polls.
import { cardActions, element, note, optionRow, verdict } from "./poll-card.js";
import { countdown } from "./quiz-clock.js";
import { quizHeadline } from "./poll-summary.js";

// The rest are behind "See all".
const TOP_PLACES = 5;

/** @param {{ canClose: boolean }} viewer */
export function quizCard(quiz, { canClose }) {
  const card = element("div", ["poll quiz-card", quiz.closed && "is-closed"]);
  const parts = quiz.closed ? results(quiz) : quiz.current ? asking(quiz) : gettingReady(quiz);
  card.append(...parts, cardActions(quiz, canClose ? "End quiz" : null));
  return card;
}

function gettingReady(quiz) {
  const step = element("p", ["quiz-step"], quiz.question);
  const title = element("p", ["poll-question"]);
  title.append(countdown(quiz));
  return [step, title, note(quiz.isMine ? "You wrote this quiz, so you can't play it." : "One point for each right answer. If it's a tie, the faster one wins.")];
}

function asking(quiz) {
  const { question, options, answer, answered } = quiz.current;
  const asked = { id: quiz.id, kind: "question", options, myVote: quiz.myVote, canVote: quiz.canVote, answer, totalVotes: answered, closed: false };
  const list = element("ol", ["poll-options"]);
  list.append(...options.map((option, index) => optionRow(asked, option, index, 0)));
  // Says which question a tap was for, so a late one can't count for the next.
  for (const button of list.querySelectorAll("button")) button.dataset.question = String(quiz.index);

  const facts = element("p", ["poll-footer"]);
  const score = quiz.isMine ? `${answered} answered` : `You have ${quiz.points === 1 ? "1 point" : `${quiz.points} points`}`;
  facts.append(element("span", [], score), countdown(quiz));
  return [element("p", ["quiz-step"], `Quiz, question ${quiz.index + 1} of ${quiz.count}`), progress(quiz), element("p", ["poll-question"], question), list, ...notes(quiz, asked), facts];
}

function notes(quiz, asked) {
  if (asked.answer) {
    const { option, explanation } = asked.answer;
    return [verdict(asked, option), ...(explanation ? [note(explanation)] : [])];
  }
  if (quiz.isMine) return [note("You wrote this quiz, so you can't play it.")];
  return quiz.myVote === null ? [] : [note("Answered. You'll see if it's right when time's up.")];
}

export function progress(quiz) {
  const dots = element("div", ["quiz-dots"]);
  dots.setAttribute("aria-hidden", "true");
  dots.append(...Array.from({ length: quiz.count }, (_, index) => element("i", [index < quiz.index && "is-done", index === quiz.index && "is-now"])));
  return dots;
}

export function results(quiz) {
  const rows = quiz.standings.map(standingRow);
  const list = element("ol", ["quiz-standings"]);
  list.append(...rows.slice(0, TOP_PLACES));
  const parts = [element("p", ["poll-question"], quizHeadline(quiz)), list];
  if (rows.length > TOP_PLACES) parts.push(everyoneElse(quiz, rows));
  const [first, second] = quiz.standings;
  if (second && first.points > 0 && first.points === second.points) parts.push(note("A tie on points goes to whoever answered faster."));
  return parts;
}

function everyoneElse(quiz, rows) {
  const more = element("details", ["quiz-more"]);
  // Someone further down shouldn't have to go looking for themselves.
  more.open = quiz.standings.findIndex((entry) => entry.isMe) >= TOP_PLACES;
  const list = element("ol", ["quiz-standings"]);
  list.start = TOP_PLACES + 1;
  list.append(...rows.slice(TOP_PLACES));
  more.append(element("summary", ["text-button"], `See all ${rows.length}`), list);
  return more;
}

function standingRow({ name, points, isMe }, index) {
  const row = element("li", ["quiz-standing", isMe && "is-me"]);
  row.append(element("span", ["quiz-place"], String(index + 1)), element("span", ["quiz-name"], isMe ? "You" : name), element("span", ["quiz-points"], String(points)));
  return row;
}
