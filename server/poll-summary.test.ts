import { describe, expect, test } from "bun:test";
import { sharePercent, summarisePoll } from "../public/js/poll-summary.js";
import type { PollView } from "./polls";

const closedPoll = (votes: number[], extra: Partial<PollView> = {}): PollView => ({
  id: "poll-1",
  kind: "poll",
  question: "What should we play next?",
  options: ["Disco", "90s rock", "Latin pop"].map((text, index) => ({ text, votes: votes[index]! })),
  totalVotes: votes.reduce((sum, count) => sum + count, 0),
  createdBy: "Emma",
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
