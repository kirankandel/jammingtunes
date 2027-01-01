import { describe, expect, test } from "bun:test";
import { labelFor, MAX_KEPT, withQuiz, type KeptQuiz } from "../public/js/kept-quizzes.js";

const quiz = (question: string, seconds = "20"): KeptQuiz => ({
  drafts: [question, "Two?"].map((text) => ({ question: text, options: ["A", "B", "", ""], right: 0, explanation: "" })),
  seconds,
});

describe("quizzes kept to play again", () => {
  test("the newest comes first, and the oldest goes once there are too many", () => {
    let kept: KeptQuiz[] = [];
    for (let n = 1; n <= MAX_KEPT + 1; n++) kept = withQuiz(kept, quiz(`Quiz ${n}?`));
    expect(kept).toHaveLength(MAX_KEPT);
    expect(labelFor(kept[0]!)).toBe(`Quiz ${MAX_KEPT + 1}? (2 questions)`);
    expect(labelFor(kept.at(-1)!)).toBe("Quiz 2? (2 questions)");
  });

  test("playing one again moves it up, with its latest time for each question", () => {
    const kept = withQuiz([quiz("New?"), quiz("Old?")], quiz("Old?", "10"));
    expect(kept.map((entry) => [entry.drafts[0]!.question, entry.seconds])).toEqual([["Old?", "10"], ["New?", "20"]]);
  });
});
