// Types for kept-quizzes.js, which runs in the browser and is unit-tested from server/kept-quizzes.test.ts.
export interface KeptQuiz {
  drafts: { question: string; options: string[]; right: number | null; explanation: string }[];
  seconds: string;
}

export const MAX_KEPT: number;
export function withQuiz(kept: readonly KeptQuiz[], quiz: KeptQuiz): KeptQuiz[];
export function labelFor(quiz: KeptQuiz): string;
export function loadQuizzes(): KeptQuiz[];
export function keepQuiz(quiz: KeptQuiz): void;
