// The open poll on the video, for the room to read from across it: the question, live bars, and a
// nudge to vote from a phone. When it closes, the result stays up briefly, then the panel goes.
// A question shows only how many have answered until it closes, even if the host has answered it:
// this is the whole room's screen. An open quiz is there for hours, so it's a small card, shown when
// nothing else is, and never its questions.

import { lettered, quizHeadline } from "./poll-summary.js";
import { countdown } from "./quiz-clock.js";

const RESULT_SHOWN_MS = 12_000;
// There's more to read, and people look for their own name.
const QUIZ_RESULT_SHOWN_MS = 25_000;
const PLACES_SHOWN = 5;

const line = (className, text = "") => Object.assign(document.createElement("p"), { className, textContent: text });

/** @param {HTMLElement} layer */
export function attachPollScreen(layer) {
  let shownId = null;
  let hideTimer = null;
  let latest = [];
  // The open quiz still running, so its scores show once it closes, even if a poll was up at the time.
  let runningQuizId = null;

  /** @param {Array<any>} polls  the deck's poll views, oldest first */
  return function renderPollScreen(polls) {
    latest = polls;
    runningQuizId = polls.find((poll) => poll.kind === "open-quiz" && !poll.closed)?.id ?? runningQuizId;
    const open = polls.find((poll) => !poll.closed && poll.kind !== "open-quiz");
    if (open) return show(open);
    const justClosed = shownId && polls.find((poll) => poll.id === shownId && poll.closed);
    if (!justClosed) return showOpenQuiz();
    // Votes can't change once closed, so a later update leaves the result and its timer alone.
    if (layer.dataset.state !== "closed") showResult(justClosed);
  };

  function showResult(poll) {
    show(poll);
    if (poll.id === runningQuizId) runningQuizId = null;
    hideTimer = setTimeout(showOpenQuiz, poll.kind === "poll" || poll.kind === "question" ? RESULT_SHOWN_MS : QUIZ_RESULT_SHOWN_MS);
  }

  function showOpenQuiz() {
    const quiz = latest.find((poll) => poll.id === runningQuizId);
    if (!quiz) return hide();
    return quiz.closed ? showResult(quiz) : show(quiz);
  }

  function show(poll) {
    clearTimeout(hideTimer);
    shownId = poll.id;
    layer.dataset.state = poll.closed ? "closed" : "open";
    layer.classList.toggle("is-small", poll.kind === "open-quiz" && !poll.closed);
    layer.hidden = false;
    if (poll.kind === "open-quiz" && !poll.closed) return layer.replaceChildren(...openQuizParts(poll));
    if (poll.kind.endsWith("quiz")) return layer.replaceChildren(...quizParts(poll));
    const top = Math.max(...poll.options.map((option) => option.votes));
    const question = Object.assign(document.createElement("p"), { className: "poll-screen-question", textContent: poll.question });
    const options = document.createElement("ol");
    options.className = "poll-screen-options";
    options.append(...poll.options.map((option, index) => (poll.kind === "question" ? answerRow(poll, option, index) : optionRow(poll, option, top))));
    const note = Object.assign(document.createElement("p"), {
      className: "poll-screen-note",
      textContent: noteText(poll),
    });
    const why = poll.closed && poll.answer?.explanation;
    layer.replaceChildren(question, options, ...(why ? [Object.assign(document.createElement("p"), { className: "poll-screen-why", textContent: why })] : []), note);
  }

  function openQuizParts(quiz) {
    const note = line("poll-screen-note", `${quiz.finished} finished`);
    if (quiz.closing) note.append(" · Last players finishing");
    else if (quiz.closesAt !== null) note.append(" · ", countdown({ phase: "closing", endsAt: quiz.closesAt }));
    return [line("poll-screen-question", quiz.question), note];
  }

  function quizParts(quiz) {
    const list = Object.assign(document.createElement("ol"), { className: "poll-screen-options" });
    if (quiz.closed) {
      list.append(...quiz.standings.slice(0, PLACES_SHOWN).map((entry, index) => standingRow(entry, index)));
      return [line("poll-screen-step", "Quiz finished"), line("poll-screen-question", quizHeadline(quiz)), list];
    }
    if (!quiz.current) {
      const title = line("poll-screen-question");
      title.append(countdown(quiz));
      return [line("poll-screen-step", quiz.question), title, line("poll-screen-note", "Answer on your phone, under Quiz")];
    }
    const { question, options, answer, answered } = quiz.current;
    const step = line("poll-screen-step", `Question ${quiz.index + 1} of ${quiz.count}`);
    step.append(countdown(quiz));
    list.append(...options.map((option, index) => answerRow({ options, answer, closed: answer !== null }, option, index)));
    return [step, line("poll-screen-question", question), list, ...(answer?.explanation ? [line("poll-screen-why", answer.explanation)] : []), line("poll-screen-note", `${answer ? "Time's up" : "Answer on your phone"} · ${answered} answered`)];
  }

  function standingRow({ name, points }, index) {
    const row = document.createElement("li");
    row.className = index === 0 && points > 0 ? "poll-screen-option is-winner" : "poll-screen-option";
    row.append(
      Object.assign(document.createElement("span"), { className: "poll-screen-text", textContent: `${index + 1}. ${name}` }),
      Object.assign(document.createElement("span"), { className: "poll-screen-count", textContent: String(points) }),
    );
    return row;
  }

  function noteText(poll) {
    if (poll.kind === "question") return `${poll.closed ? "Question closed" : "Answer on your phone"} · ${poll.totalVotes} answered`;
    const votes = poll.totalVotes === 1 ? "1 vote" : `${poll.totalVotes} votes`;
    return `${poll.closed ? "Poll closed" : "Vote on your phone"} · ${votes}`;
  }

  function answerRow(poll, option, index) {
    const row = document.createElement("li");
    const right = poll.closed && poll.answer?.option === index;
    row.className = right ? "poll-screen-option is-right" : "poll-screen-option";
    row.append(Object.assign(document.createElement("span"), { className: "poll-screen-text", textContent: lettered(poll, index) }));
    if (poll.closed) row.append(Object.assign(document.createElement("span"), { className: "poll-screen-count", textContent: String(option.votes) }));
    return row;
  }

  function optionRow(poll, option, top) {
    const row = document.createElement("li");
    const winner = poll.closed && top > 0 && option.votes === top;
    row.className = winner ? "poll-screen-option is-winner" : "poll-screen-option";
    const share = poll.totalVotes === 0 ? 0 : Math.round((option.votes / poll.totalVotes) * 100);
    row.style.setProperty("--share", `${share}%`);
    row.append(
      Object.assign(document.createElement("span"), { className: "poll-screen-text", textContent: option.text }),
      Object.assign(document.createElement("span"), { className: "poll-screen-count", textContent: String(option.votes) }),
    );
    return row;
  }

  function hide() {
    clearTimeout(hideTimer);
    shownId = null;
    layer.hidden = true;
    delete layer.dataset.state;
    layer.replaceChildren();
  }
}
