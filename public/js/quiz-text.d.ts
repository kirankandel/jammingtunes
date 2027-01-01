// Types for quiz-text.js, which runs in the browser and is unit-tested from server/quiz-text.test.ts.
import type { KeptQuiz } from "./kept-quizzes.js";

export function readQuiz(pasted: string): { drafts: KeptQuiz["drafts"]; seconds: number | null; minutes: number | null | undefined };
