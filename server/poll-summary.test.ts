import { describe, expect, test } from "bun:test";
import { quizHeadline, sharePercent, summarisePoll } from "../public/js/poll-summary.js";
import type { PollView } from "./polls";
import type { QuizView, Standing } from "./quiz";

const closedPoll = (votes: number[], extra: Partial<PollView> = {}): PollView => ({
  id: "poll-1",
  kind: "poll",
  question: "What should we play next?",
  options: ["Disco", "90s rock", "Latin pop"].map((text, index) => ({ text, votes: votes[index]! })),
  totalVotes: votes.reduce((sum, count) => sum + count, 0),
  createdBy: "Emma",
  createdAt: 0,
  closesAt: null,
  closed: true,
  myVote: null,
  canVote: false,
  answer: null,
  ...extra,
});

describe("sharePercent", () => {
  test("rounds to a whole percentage", () => {
    expect(sharePercent(1, 3)).toBe(33);
    expect(sharePercent(2, 3)).toBe(67);
  });

  test("is zero when nobody has voted", () => {
    expect(sharePercent(0, 0)).toBe(0);
  });
});

describe("summarisePoll", () => {
  test("a poll with one winner", () => {
    expect(summarisePoll(closedPoll([8, 5, 3]))).toBe("Disco won with 50%");
  });

  test("a tie names everyone in it", () => {
    expect(summarisePoll(closedPoll([2, 2, 1]))).toBe("Tie: Disco and 90s rock");
    expect(summarisePoll(closedPoll([1, 1, 1]))).toBe("Tie: Disco, 90s rock and Latin pop");
  });

  test("a poll nobody voted in", () => {
    expect(summarisePoll(closedPoll([0, 0, 0]))).toBe("No votes");
  });

  test.each([
    [1, "You got it right"],
    [0, "Not quite, it was B. 90s rock"],
    [null, "The answer was B. 90s rock"],
  ])("a question where this person chose %p", (myVote, summary) => {
    expect(summarisePoll(closedPoll([1, 1, 0], { kind: "question", myVote, answer: { option: 1, explanation: "" } }))).toBe(summary);
  });
});

describe("a finished quiz", () => {
  const quiz = (standings: Standing[]): QuizView => ({
    id: "quiz-1", kind: "quiz", question: "Quiz, 5 questions", createdBy: "Host", createdAt: 0, closed: true, canVote: false, myVote: null,
    phase: "finished", endsAt: null, index: 4, count: 5, isMine: false, current: null, points: 0, standings,
  });
  const place = (name: string, points: number, isMe = false): Standing => ({ name, points, isMe });

  test("says who won and where you came", () => {
    expect(summarisePoll(quiz([place("Olivia", 5), place("Jack", 4, true)]))).toBe("Olivia won, you came 2nd");
    expect(summarisePoll(quiz([place("Olivia", 5), place("Emma", 4), place("Jack", 3, true)]))).toBe("Olivia won, you came 3rd");
    expect(summarisePoll(quiz([place("Jack", 4, true)]))).toBe("You won with 4 of 5");
    expect(summarisePoll(quiz([place("Olivia", 5)]))).toBe("Olivia won with 5 of 5");
  });

  test("has no winner when nobody scored or played", () => {
    expect(summarisePoll(quiz([place("Jack", 0, true)]))).toBe("Nobody scored");
    expect(quizHeadline(quiz([]))).toBe("Nobody scored");
  });

  test("headlines the winner", () => {
    expect(quizHeadline(quiz([place("Olivia", 5)]))).toBe("Olivia wins with 5 of 5");
    expect(quizHeadline(quiz([place("Jack", 4, true)]))).toBe("You win with 4 of 5");
  });
});
