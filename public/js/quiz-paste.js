// The quiz form's "Paste a whole quiz" box, and the list of what it read, to check before starting.

import { readQuiz } from "./quiz-text.js";

const EXAMPLE = `Who sang Tum Hi Ho?
A) Atif Aslam
B) Arijit Singh *
Why: It made him a star.

Largest planet?
A) Mars
B) Jupiter
Answer: B`;

/**
 * @param {{ countWritten: () => number, onRead: (quiz: object) => void, onPick: (index: number) => void }} handlers
 *   countWritten: how many questions a pasted quiz would replace.
 */
export function quizPaste({ countWritten, onRead, onPick }) {
  const box = Object.assign(document.createElement("details"), { className: "quiz-paste" });
  const summary = Object.assign(document.createElement("summary"), { textContent: "Paste a whole quiz" });
  const hint = Object.assign(document.createElement("p"), { className: "quiz-paste-hint", id: "quiz-paste-hint", textContent: "Text or JSON, up to 10 questions. Put a star after the right option." });
  const text = Object.assign(document.createElement("textarea"), { className: "app-dialog-field", rows: 9, placeholder: EXAMPLE, spellcheck: false });
  text.setAttribute("aria-label", "The quiz to paste");
  text.setAttribute("aria-describedby", hint.id);
  const problem = Object.assign(document.createElement("p"), { className: "quiz-paste-problem", hidden: true });
  problem.setAttribute("role", "alert");
  const read = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: "Use these questions" });
  box.append(summary, hint, text, problem, read);

  const review = Object.assign(document.createElement("div"), { className: "quiz-paste-review", hidden: true });
  const outcome = document.createElement("p");
  outcome.setAttribute("role", "status");
  const list = document.createElement("ol");
  review.append(outcome, list);
  let hasPasted = false;
  let mayReplace = false;

  function say(message) {
    problem.textContent = message;
    problem.hidden = message === "";
  }

  text.addEventListener("input", () => {
    mayReplace = false;
    say("");
  });
  read.addEventListener("click", () => {
    try {
      const quiz = readQuiz(text.value);
      const written = countWritten();
      if (written > 0 && !mayReplace) {
        mayReplace = true;
        say(`This replaces the ${written === 1 ? "question" : `${written} questions`} already in the form. Press again to go ahead.`);
        return;
      }
      hasPasted = true;
      mayReplace = false;
      text.value = "";
      say("");
      box.open = false;
      onRead(quiz);
    } catch (error) {
      say(error.message);
    }
  });

  return {
    box,
    review,
    /** Keeps the list in step with the questions, also as they're changed or removed. */
    show(isVisible, drafts) {
      box.hidden = !isVisible;
      review.hidden = !isVisible || !hasPasted;
      if (review.hidden) return;
      const unmarked = drafts.filter(({ right }) => right === null).length;
      outcome.textContent = unmarked === 0 ? "Check the right answers, then start." : `${unmarked} of ${drafts.length} still ${unmarked === 1 ? "needs its" : "need their"} right answer marked.`;
      list.replaceChildren(...drafts.map((draft, index) => reviewRow(draft, () => onPick(index))));
    },
    reset() {
      hasPasted = false;
      mayReplace = false;
      text.value = "";
      box.open = false;
      say("");
    },
  };
}

function reviewRow({ question, options, right }, onClick) {
  const row = document.createElement("li");
  const button = Object.assign(document.createElement("button"), { type: "button" });
  const answer = Object.assign(document.createElement("span"), { className: "quiz-paste-answer", textContent: right === null ? "Mark the right answer" : options[right] });
  answer.classList.toggle("is-missing", right === null);
  button.append(Object.assign(document.createElement("span"), { textContent: question || "Not written yet" }), answer);
  button.addEventListener("click", onClick);
  row.append(button);
  return row;
}
