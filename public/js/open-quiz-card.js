// The card for an open quiz, which each person plays when it suits them: start, one question at a
// time on their own clock, their score, and once it closes, who won and the answers. The clicks are
// handled in polls.js, as for polls.
import { cardActions, element, note, optionRow, verdict } from "./poll-card.js";
import { progress, results } from "./quiz-card.js";
import { countdown } from "./quiz-clock.js";

/** @param {{ canClose: boolean, sharedScreen: boolean, movingOn: boolean }} viewer  movingOn: the next question is about to open by itself */
export function openQuizCard(quiz, { canClose, sharedScreen, movingOn }) {
  const card = element("div", ["poll quiz-card", quiz.closed && "is-closed"]);
  card.append(...parts(quiz, sharedScreen, movingOn), cardActions(quiz, canClose ? "Close quiz" : null));
  return card;
}

function parts(quiz, sharedScreen, movingOn) {
  if (quiz.closed) return [...results(quiz), answers(quiz)];
  if (quiz.isMine) return [title(quiz.question), note("You wrote this quiz, so you can't play it. The scores and answers show here when it closes."), facts(quiz)];
  if (quiz.current) return playing(quiz);
  if (quiz.isDone) return done(quiz);
  if (quiz.closing && !quiz.canVote) return tooLate(quiz);
  return quiz.index === 0 ? ready(quiz, sharedScreen) : between(quiz, movingOn);
}

function ready(quiz, sharedScreen) {
  const rules = `You get ${quiz.seconds} seconds for each question, from when it shows, and one try. The next one follows by itself. The answers stay hidden until the quiz closes.`;
  const start = nextButton(quiz, "Start");
  return [title(quiz.question), note(rules), ...(sharedScreen ? [note("The questions will show on this screen while you play.")] : []), start, facts(quiz)];
}

function playing(quiz) {
  const options = quiz.current.options.map((text) => ({ text, votes: null }));
  const asked = { id: quiz.id, kind: "question", options, myVote: null, canVote: true, answer: null, totalVotes: 0, closed: false };
  const list = element("ol", ["poll-options"]);
  list.append(...options.map((option, index) => optionRow(asked, option, index, 0)));
  for (const button of list.querySelectorAll("button")) button.dataset.question = String(quiz.index);
  const left = element("p", ["poll-footer"]);
  left.append(countdown({ phase: "question", endsAt: quiz.current.endsAt }));
  return [step(`Open quiz, question ${quiz.index + 1} of ${quiz.count}`), progress(quiz), title(quiz.current.question), list, left];
}

function between(quiz, movingOn) {
  const next = movingOn ? [note("Next question coming up.")] : [note("The clock starts when you open the next question."), nextButton(quiz, "Next question")];
  return [
    step(`Open quiz, ${quiz.index} of ${quiz.count} done`),
    progress(quiz),
    title(quiz.ranOut ? "Time ran out" : "Answered"),
    ...next,
    facts(quiz),
  ];
}

function done(quiz) {
  const ranOut = quiz.ranOut ? [note("Time ran out on the last question.")] : [];
  return [step("Open quiz, all done"), title(`You got ${quiz.points} of ${quiz.count}`), ...ranOut, note("Who won and the right answers show here when the quiz closes."), facts(quiz)];
}

function answers(quiz) {
  const more = element("details", ["quiz-more"]);
  more.append(element("summary", ["text-button"], "See the answers"), ...quiz.review.map((asked) => reviewed(quiz, asked)));
  return more;
}

function reviewed(quiz, { question, options, answer, answered, myVote }) {
  const asked = { id: quiz.id, kind: "question", options, myVote, canVote: false, answer, totalVotes: answered, closed: true };
  const list = element("ol", ["poll-options"]);
  list.append(...options.map((option, index) => optionRow(asked, option, index, 0)));
  const part = element("div", ["quiz-review"]);
  part.append(title(question), list, verdict(asked, answer.option), ...(answer.explanation ? [note(answer.explanation)] : []));
  return part;
}

function tooLate(quiz) {
  return [title("Time's up"), note("The last players are finishing. Who won and the answers show here next."), facts(quiz)];
}

function facts(quiz) {
  const line = element("p", ["poll-footer"]);
  line.append(element("span", [], `${quiz.finished} finished`), closingTime(quiz));
  return line;
}

function closingTime(quiz) {
  if (quiz.closing) return element("span", [], "Last players finishing");
  if (quiz.closesAt === null) return element("span", [], "Open until the host closes it");
  return countdown({ phase: "closing", endsAt: quiz.closesAt });
}

// Says which question it's for, so a double tap can't skip one.
function nextButton(quiz, label) {
  const button = element("button", ["invite-button invite-button-primary quiz-next"], label);
  button.type = "button";
  button.dataset.pollNext = quiz.id;
  button.dataset.question = String(quiz.index);
  return button;
}

const title = (text) => element("p", ["poll-question"], text);
const step = (text) => element("p", ["quiz-step"], text);
