import { describe, expect, test } from "bun:test";
import { MOVING_ON_MS, OpenQuizzes, type OpenQuizInput } from "./open-quiz";
import { CLOSED_POLL_LIFETIME_MS } from "./polls";
import { describeWinner } from "./quiz";

const host = { seatId: "host", name: "Host" };
const emma = { seatId: "emma", name: "Emma" };
const jack = { seatId: "jack", name: "Jack" };

const ask = (question: string, right: number) => ({ question, options: ["A side", "B side", "C side"], answer: { option: right, explanation: "Because." } });
const input: OpenQuizInput = { questions: [ask("One?", 0), ask("Two?", 1)], seconds: 15, minutes: 60 };
const HOUR = 60 * 60_000;

function opened(change: Partial<OpenQuizInput> = {}) {
  let now = 1_000_000;
  const quizzes = new OpenQuizzes(() => now);
  const created = quizzes.create(host, { ...input, ...change });
  if (!created.ok) throw new Error(created.reason);
  const { id } = created.quiz;
  return {
    quizzes,
    id,
    wait: (ms: number) => void (now += ms),
    view: (seatId = "emma") => quizzes.viewFor(seatId)[0]!,
    // Plays every question, each answered after ms.
    play: (person: typeof emma, options: number[], ms: number) => {
      for (const [index, option] of options.entries()) {
        expect(quizzes.showNext(id, person, index)).toBe("counted");
        now += ms;
        expect(quizzes.answer(id, person, index, option)).toBe("counted");
      }
    },
  };
}

describe("an open quiz", () => {
  test("is checked like a live one, and offers set times to stay open", () => {
    const refused = (change: Partial<OpenQuizInput>) => new OpenQuizzes().create(host, { ...input, ...change });
    expect(refused({ minutes: 45 })).toEqual({ ok: false, reason: "invalid-minutes" });
    expect(refused({ seconds: 7 })).toEqual({ ok: false, reason: "invalid-seconds" });
    expect(refused({ questions: [ask("One?", 0), ask(" ", 0)] })).toEqual({ ok: false, reason: "invalid-quiz-question", index: 1 });
    const { quizzes } = opened();
    expect(quizzes.create(emma, input)).toEqual({ ok: false, reason: "one-open" });
  });

  test("can close after as little as 10 or 15 minutes", () => {
    for (const minutes of [10, 15]) {
      const { quizzes, wait } = opened({ minutes });
      wait(minutes * 60_000 - 1);
      expect(quizzes.closeExpired()).toBeNull();
      wait(1);
      expect(quizzes.closeExpired()).toMatchObject({ closed: true });
    }
  });

  test("each person has their own clock, which starts when they're shown a question", () => {
    const { quizzes, id, wait, view } = opened();
    wait(20 * 60_000);
    expect(view()).toMatchObject({ index: 0, current: null, canVote: true });
    quizzes.showNext(id, emma, 0);
    expect(view()).toMatchObject({ index: 0, current: { question: "One?", options: ["A side", "B side", "C side"] } });
    wait(10_000);
    quizzes.showNext(id, jack, 0);
    wait(6_000);
    expect(view("emma")).toMatchObject({ current: null, ranOut: true, index: 1 });
    expect(view("jack").current).not.toBeNull();
    expect(quizzes.answer(id, emma, 0, 0)).toBe("unavailable");
    expect(quizzes.answer(id, jack, 0, 0)).toBe("counted");
  });

  test("a question can't be seen twice, skipped or answered twice", () => {
    const { quizzes, id, view } = opened();
    expect(quizzes.showNext(id, emma, 1)).toBe("unavailable");
    quizzes.showNext(id, emma, 0);
    expect(quizzes.showNext(id, emma, 0)).toBe("unavailable");
    expect(quizzes.showNext(id, emma, 1)).toBe("unavailable");
    expect(quizzes.answer(id, emma, 0, 9)).toBe("unavailable");
    expect(quizzes.answer(id, emma, 0, 0)).toBe("counted");
    expect(quizzes.answer(id, emma, 0, 1)).toBe("already-answered");
    expect(quizzes.showNext(id, emma, 0)).toBe("unavailable");
    expect(view().index).toBe(1);
  });

  test("nobody sees a right answer before it closes, and a score only once they're done", () => {
    const { quizzes, id, view, play } = opened();
    quizzes.showNext(id, emma, 0);
    quizzes.answer(id, emma, 0, 0);
    expect(view().points).toBeNull();
    play(jack, [0, 2], 1000);
    expect(view("jack")).toMatchObject({ isDone: true, points: 1, canVote: false, started: 2, finished: 1 });
    for (const seatId of ["emma", "jack", "host"]) {
      expect(view(seatId)).toMatchObject({ review: [], standings: [] });
      expect(JSON.stringify(view(seatId))).not.toContain("Because.");
    }
  });

  test("whoever wrote it can't play it", () => {
    const { quizzes, id, view } = opened();
    expect(quizzes.showNext(id, host, 0)).toBe("own-question");
    expect(view("host")).toMatchObject({ isMine: true, canVote: false });
  });

  test("closes on time, with the winner, everyone's place and the answers", () => {
    const { quizzes, id, wait, view, play } = opened();
    play(emma, [0, 1], 5000);
    play(jack, [0, 1], 2000);
    expect(quizzes.closeExpired()).toBeNull();
    wait(HOUR);
    expect(quizzes.showNext(id, { seatId: "noah", name: "Noah" }, 0)).toBe("unavailable");
    expect(describeWinner(quizzes.closeExpired()!)).toBe("Quiz finished: Jack won with 2 of 2, the fastest.");
    expect(view().standings).toEqual([{ name: "Jack", points: 2, isMe: false }, { name: "Emma", points: 2, isMe: true }]);
    expect(view().review[1]).toMatchObject({ question: "Two?", answer: { option: 1, explanation: "Because." }, answered: 2, myVote: 1, options: [{ votes: 0 }, { votes: 2 }, { votes: 0 }] });
  });

  test("someone halfway through when it closes keeps the points they have", () => {
    const { quizzes, id, view } = opened({ minutes: null });
    quizzes.showNext(id, emma, 0);
    quizzes.answer(id, emma, 0, 0);
    quizzes.showNext(id, emma, 1);
    quizzes.end(id);
    expect(view()).toMatchObject({ closed: true, current: null, points: 1 });
  });

  test("someone playing when time is up can finish, but nobody can start", () => {
    const { quizzes, id, wait, view } = opened({ minutes: 10 });
    wait(10 * 60_000 - 1_000);
    quizzes.showNext(id, emma, 0);
    wait(1_000);
    expect(quizzes.closeExpired()).toBeNull();
    expect(quizzes.showNext(id, jack, 0)).toBe("unavailable");
    expect(view("jack")).toMatchObject({ closing: true, canVote: false });
    expect(quizzes.answer(id, emma, 0, 0)).toBe("counted");
    expect(quizzes.closeExpired()).toBeNull();
    wait(1_000);
    expect(quizzes.showNext(id, emma, 1)).toBe("counted");
    expect(quizzes.answer(id, emma, 1, 1)).toBe("counted");
    expect(quizzes.closeExpired()!.standings).toMatchObject([{ name: "Emma", points: 2 }]);
  });

  test("after time is up, it doesn't wait for someone who stopped between questions", () => {
    const { quizzes, id, wait } = opened({ minutes: 10 });
    wait(10 * 60_000 - 1_000);
    quizzes.showNext(id, emma, 0);
    wait(1_000);
    expect(quizzes.nextChangeAt).toBe(1_000_000 + 10 * 60_000 + 14_000);
    wait(14_000);
    expect(quizzes.closeExpired()).toBeNull();
    expect(quizzes.nextChangeAt).toBe(1_000_000 + 10 * 60_000 + 14_000 + MOVING_ON_MS);
    wait(MOVING_ON_MS);
    expect(quizzes.showNext(id, emma, 1)).toBe("unavailable");
    expect(quizzes.closeExpired()).toMatchObject({ closed: true });
  });

  test("knows when it next changes by itself", () => {
    const { quizzes, id } = opened();
    expect(quizzes.nextChangeAt).toBe(1_000_000 + HOUR);
    quizzes.showNext(id, emma, 0);
    expect(quizzes.nextChangeAt).toBe(1_000_000 + 15_000);
    quizzes.answer(id, emma, 0, 0);
    expect(quizzes.nextChangeAt).toBe(1_000_000 + HOUR);
    expect(opened({ minutes: null }).quizzes.nextChangeAt).toBeNull();
  });

  test("survives a restart while it's open, and a banned player leaves it", () => {
    const { quizzes, id, view, play } = opened();
    play(jack, [0, 1], 1000);
    quizzes.showNext(id, emma, 0);
    const restored = new OpenQuizzes(() => 1_002_000);
    restored.restore(JSON.parse(JSON.stringify(quizzes.toSnapshot())));
    expect(restored.viewFor("emma")).toEqual([view()]);
    expect(restored.answer(id, emma, 0, 0)).toBe("counted");
    expect(restored.removePlayer("jack")).toBe(true);
    expect(restored.end(id)!.standings.map((entry) => entry.name)).toEqual(["Emma"]);
  });

  test("goes some hours after it closes, and stays while it's open", () => {
    const { quizzes, id, wait } = opened({ minutes: null });
    wait(2 * CLOSED_POLL_LIFETIME_MS);
    expect(quizzes.prune()).toBe(false);
    quizzes.end(id);
    wait(CLOSED_POLL_LIFETIME_MS - 1);
    expect(quizzes.prune()).toBe(false);
    wait(1);
    expect(quizzes.prune()).toBe(true);
    expect(quizzes.has(id)).toBe(false);
  });
});
