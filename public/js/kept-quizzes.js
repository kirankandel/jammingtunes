// The quizzes started on this device, so one can be played again without typing it out. They stay in
// this browser: the right answers are in them.
const STORAGE_KEY = "jammingtunes.quizzes";
export const MAX_KEPT = 10;

const sameQuestions = (a, b) => JSON.stringify(a.drafts) === JSON.stringify(b.drafts);

/** The list with this quiz first. Played again unchanged, it moves up rather than showing twice. */
export function withQuiz(kept, quiz) {
  return [quiz, ...kept.filter((other) => !sameQuestions(other, quiz))].slice(0, MAX_KEPT);
}

export function labelFor({ drafts }) {
  return `${drafts[0].question.trim()} (${drafts.length} questions)`;
}

export function loadQuizzes() {
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch (error) {
    console.warn("Couldn't read the earlier quizzes:", error);
    return [];
  }
}

export function keepQuiz(quiz) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(withQuiz(loadQuizzes(), quiz)));
  } catch (error) {
    console.warn("Couldn't keep this quiz for later:", error);
  }
}
