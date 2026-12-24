import { describe, expect, test } from "bun:test";
import { CLOSED_POLL_LIFETIME_MS } from "./polls";
import { ANSWER_SHOWN_MS, describeWinner, MAX_QUIZ_QUESTIONS, Quizzes, STARTING_MS, type QuizInput } from "./quiz";

const host = { seatId: "host", name: "Host" };
const emma = { seatId: "emma", name: "Emma" };
const jack = { seatId: "jack", name: "Jack" };
const room = new Set(["emma", "jack"]);

const ask = (question: string, right: number) => ({ question, options: ["A side", "B side", "C side"], answer: { option: right, explanation: "Because." } });
const input: QuizInput = { questions: [ask("One?", 0), ask("Two?", 1)], seconds: 20 };

function playing(quizInput = input) {
  let now = 1_000_000;
  const quizzes = new Quizzes(() => now);
  const created = quizzes.create(host, quizInput);
  if (!created.ok) throw new Error(created.reason);
  const wait = (ms: number) => {
    now += ms;
    return quizzes.advance(room);
  };
  return { quizzes, id: created.quiz.id, wait, view: (seatId = "emma") => quizzes.viewFor(seatId)[0]! };
}

describe("creating a quiz", () => {
  const refused = (change: Partial<QuizInput>) => new Quizzes().create(host, { ...input, ...change });

  test("needs 2 to 10 questions and an offered time", () => {
    expect(refused({ questions: [ask("One?", 0)] })).toEqual({ ok: false, reason: "invalid-count" });
    expect(refused({ questions: Array.from({ length: MAX_QUIZ_QUESTIONS + 1 }, (_, i) => ask(`Q${i}?`, 0)) })).toEqual({ ok: false, reason: "invalid-count" });
    expect(refused({ seconds: 7 })).toEqual({ ok: false, reason: "invalid-seconds" });
  });

  test("says which question is wrong", () => {
    expect(refused({ questions: [ask("One?", 0), ask(" ", 0)] })).toEqual({ ok: false, reason: "invalid-quiz-question", index: 1 });
    expect(refused({ questions: [ask("One?", 3), ask("Two?", 0)] })).toEqual({ ok: false, reason: "invalid-quiz-question", index: 0 });
  });

  test("allows one at a time", () => {
    const { quizzes, id } = playing();
    expect(quizzes.create(emma, input)).toEqual({ ok: false, reason: "one-open" });
    quizzes.end(id);
    expect(quizzes.create(emma, input).ok).toBe(true);
  });
});

describe("playing", () => {
  test("gives people time to get ready, then asks, shows the answer and moves on by itself", () => {
    const { wait, view } = playing();
    expect(view()).toMatchObject({ phase: "starting", current: null, canVote: false });
    expect(wait(STARTING_MS - 1)).toBeNull();
    wait(1);
    expect(view()).toMatchObject({ phase: "question", index: 0, canVote: true });
    wait(20_000);
    expect(view()).toMatchObject({ phase: "answer", index: 0, canVote: false });
    wait(ANSWER_SHOWN_MS);
    expect(view()).toMatchObject({ phase: "question", index: 1 });
    wait(20_000);
    wait(ANSWER_SHOWN_MS);
    expect(view()).toMatchObject({ phase: "finished", closed: true, endsAt: null });
  });

  test("keeps the answer, the counts and the point to itself until time is up", () => {
    const { quizzes, id, wait, view } = playing();
    wait(STARTING_MS);
    expect(quizzes.answer(id, emma, 0, 0)).toBe("counted");
    expect(view().current).toMatchObject({ answer: null, answered: 1, options: [{ votes: null }, { votes: null }, { votes: null }] });
    expect(view()).toMatchObject({ points: 0, myVote: 0 });
    wait(20_000);
    expect(view().current).toMatchObject({ answer: { option: 0, explanation: "Because." }, options: [{ votes: 1 }, { votes: 0 }, { votes: 0 }] });
    expect(view().points).toBe(1);
  });

  test("moves on once everyone online has answered", () => {
    const { quizzes, id, wait, view } = playing();
    wait(STARTING_MS);
    quizzes.answer(id, emma, 0, 0);
    expect(quizzes.advance(room)).toBeNull();
    quizzes.answer(id, jack, 0, 1);
    expect(quizzes.advance(room)).not.toBeNull();
    expect(view().phase).toBe("answer");
  });

  test("an empty room waits for the clock", () => {
    const { quizzes, wait } = playing();
    wait(STARTING_MS);
    expect(quizzes.advance(new Set())).toBeNull();
  });

  test("takes one answer each, not from whoever wrote it, and none late or for another question", () => {
    const { quizzes, id, wait } = playing();
    expect(quizzes.answer(id, emma, 0, 0)).toBe("unavailable");
    wait(STARTING_MS);
    expect(quizzes.answer(id, host, 0, 0)).toBe("own-question");
    expect(quizzes.answer(id, emma, 1, 0)).toBe("unavailable");
    expect(quizzes.answer(id, emma, 0, 9)).toBe("unavailable");
    expect(quizzes.answer(id, emma, 0, 0)).toBe("counted");
    expect(quizzes.answer(id, emma, 0, 1)).toBe("already-answered");
    wait(20_000);
    expect(quizzes.answer(id, jack, 0, 0)).toBe("unavailable");
  });
});

describe("the result", () => {
  function finished(emmaMs: number, jackMs: number, jackSecond = 1) {
    const game = playing();
    game.wait(STARTING_MS);
    const order = [{ who: emma, at: emmaMs }, { who: jack, at: jackMs }].sort((a, b) => a.at - b.at);
    let passed = 0;
    for (const { who, at } of order) {
      game.wait(at - passed);
      passed = at;
      game.quizzes.answer(game.id, who, 0, 0);
    }
    game.wait(0);
    game.wait(ANSWER_SHOWN_MS);
    game.quizzes.answer(game.id, emma, 1, 1);
    game.quizzes.answer(game.id, jack, 1, jackSecond);
    game.wait(0);
    game.wait(ANSWER_SHOWN_MS);
    return game;
  }

  test("ranks by points", () => {
    const { view } = finished(5000, 1000, 0);
    expect(view().standings).toEqual([{ name: "Emma", points: 2, isMe: true }, { name: "Jack", points: 1, isMe: false }]);
    expect(describeWinner(view())).toBe("Quiz finished: Emma won with 2 of 2.");
  });

  test("breaks a tie by who answered faster", () => {
    const { view } = finished(5000, 1000);
    expect(view().standings.map((entry) => entry.name)).toEqual(["Jack", "Emma"]);
    expect(describeWinner(view())).toBe("Quiz finished: Jack won with 2 of 2, the fastest.");
  });

  test("says so when nobody scored", () => {
    const { quizzes, id } = playing();
    expect(describeWinner(quizzes.end(id)!)).toBe("Quiz finished: nobody scored.");
  });

  test("a banned player leaves the standings", () => {
    const { quizzes, view } = finished(5000, 1000);
    expect(quizzes.removePlayer("jack")).toBe(true);
    expect(view().standings.map((entry) => entry.name)).toEqual(["Emma"]);
  });

  test("survives a restart once finished; one in progress doesn't", () => {
    const { quizzes, view } = finished(5000, 1000);
    quizzes.create(host, input);
    const restored = new Quizzes(() => 1_000_000);
    restored.restore(JSON.parse(JSON.stringify(quizzes.toSnapshot())));
    expect(restored.viewFor("emma")).toEqual([view()]);
  });
});

describe("clearing finished quizzes", () => {
  test("a quiz goes some hours after it ends, and a running one stays", () => {
    let now = 1_000_000;
    const quizzes = new Quizzes(() => now);
    const created = quizzes.create(host, input);
    if (!created.ok) throw new Error(created.reason);
    now += 2 * CLOSED_POLL_LIFETIME_MS;
    expect(quizzes.prune()).toBe(false);
    quizzes.end(created.quiz.id);
    now += CLOSED_POLL_LIFETIME_MS - 1;
    expect(quizzes.prune()).toBe(false);
    now += 1;
    expect(quizzes.prune()).toBe(true);
    expect(quizzes.viewFor("emma")).toEqual([]);
  });

  test("one saved before the end time was kept counts from its start", () => {
    let now = 1_000_000;
    const quizzes = new Quizzes(() => now);
    const created = quizzes.create(host, input);
    if (!created.ok) throw new Error(created.reason);
    quizzes.end(created.quiz.id);
    const saved = quizzes.toSnapshot().map(({ finishedAt, ...older }) => older);
    const restored = new Quizzes(() => now);
    restored.restore(saved);
    expect(restored.viewFor("emma")).toHaveLength(1);
    now += CLOSED_POLL_LIFETIME_MS;
    expect(restored.prune()).toBe(true);
  });
});
