import { describe, expect, test } from "bun:test";
import { CLOSED_POLL_LIFETIME_MS, describeResult, MAX_EXPLANATION_LENGTH, MAX_KEPT_POLLS, MAX_OPTIONS, MAX_QUESTION_LENGTH, Polls, type PollInput } from "./polls";

const host = { seatId: "host", name: "Host" };
const emma = { seatId: "emma", name: "Emma" };
const jack = { seatId: "jack", name: "Jack" };
const liam = { seatId: "liam", name: "Liam" };

const music: PollInput = { question: "Next hour?", options: ["90s", "Bollywood", "Afrobeats"], minutes: 5, answer: null };

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

function started(polls = new Polls()) {
  const created = polls.create(host, music);
  if (!created.ok) throw new Error(created.reason);
  return { polls, id: created.poll.id };
}

const counts = (polls: Polls, seatId = "nobody") => polls.viewFor(seatId)[0]!.options.map((option) => option.votes);

describe("creating a poll", () => {
  test("trims the question and options, and starts with no votes", () => {
    const polls = new Polls();
    const created = polls.create(host, { question: "  Next hour?  ", options: [" 90s ", "Bollywood"], minutes: null, answer: null });
    expect(created.ok && created.poll).toMatchObject({
      question: "Next hour?",
      options: [{ text: "90s", votes: 0 }, { text: "Bollywood", votes: 0 }],
      totalVotes: 0,
      createdBy: "Host",
      closesAt: null,
      closed: false,
      myVote: null,
    });
  });

  test("refuses a missing or too-long question", () => {
    const polls = new Polls();
    expect(polls.create(host, { ...music, question: "   " })).toEqual({ ok: false, reason: "invalid-question" });
    expect(polls.create(host, { ...music, question: "x".repeat(MAX_QUESTION_LENGTH + 1) })).toEqual({ ok: false, reason: "invalid-question" });
  });

  test("needs two to four distinct, non-empty options", () => {
    const polls = new Polls();
    const refused = { ok: false, reason: "invalid-options" } as const;
    expect(polls.create(host, { ...music, options: ["Only one"] })).toEqual(refused);
    expect(polls.create(host, { ...music, options: Array.from({ length: MAX_OPTIONS + 1 }, (_, i) => `Option ${i}`) })).toEqual(refused);
    expect(polls.create(host, { ...music, options: ["90s", " "] })).toEqual(refused);
    expect(polls.create(host, { ...music, options: ["90s", "90S"] })).toEqual(refused);
  });

  test("takes only the offered durations", () => {
    const polls = new Polls();
    expect(polls.create(host, { ...music, minutes: 3 as never })).toEqual({ ok: false, reason: "invalid-duration" });
  });

  test("allows one open poll at a time, and another once it closes", () => {
    const { polls, id } = started();
    expect(polls.create(emma, music)).toEqual({ ok: false, reason: "one-open" });
    polls.close(id);
    expect(polls.create(emma, music).ok).toBe(true);
  });
});

describe("voting", () => {
  test("counts one vote per person, and lets them change it", () => {
    const { polls, id } = started();
    expect(polls.vote(id, emma.seatId, 0)).toBe("counted");
    expect(polls.vote(id, jack.seatId, 0)).toBe("counted");
    expect(counts(polls)).toEqual([2, 0, 0]);
    expect(polls.vote(id, emma.seatId, 2)).toBe("counted");
    expect(counts(polls)).toEqual([1, 0, 1]);
    expect(polls.viewFor(emma.seatId)[0]!.totalVotes).toBe(2);
  });

  test("shows each person only their own vote", () => {
    const { polls, id } = started();
    polls.vote(id, emma.seatId, 1);
    expect(polls.viewFor(emma.seatId)[0]!.myVote).toBe(1);
    expect(polls.viewFor(jack.seatId)[0]!.myVote).toBeNull();
  });

  test("refuses an option that doesn't exist, an unknown poll and a closed one", () => {
    const { polls, id } = started();
    expect(polls.vote(id, emma.seatId, 3)).toBe("unavailable");
    expect(polls.vote(id, emma.seatId, -1)).toBe("unavailable");
    expect(polls.vote(id, emma.seatId, 0.5)).toBe("unavailable");
    expect(polls.vote("nope", emma.seatId, 0)).toBe("unavailable");
    polls.close(id);
    expect(polls.vote(id, emma.seatId, 0)).toBe("unavailable");
  });

  test("a banned person's votes stop counting", () => {
    const { polls, id } = started();
    polls.vote(id, emma.seatId, 0);
    polls.vote(id, jack.seatId, 1);
    expect(polls.removeVotesBy(emma.seatId)).toBe(true);
    expect(counts(polls)).toEqual([0, 1, 0]);
    expect(polls.removeVotesBy(emma.seatId)).toBe(false);
  });
});

describe("closing", () => {
  test("the host closes an open poll once; it keeps its result", () => {
    const { polls, id } = started();
    polls.vote(id, emma.seatId, 0);
    expect(polls.close(id)).toMatchObject({ closed: true, totalVotes: 1 });
    expect(polls.close(id)).toBeNull();
    expect(polls.open).toBeNull();
    expect(polls.viewFor(emma.seatId)[0]).toMatchObject({ closed: true, myVote: 0 });
  });

  test("closes a timed poll once its time is up, and leaves an untimed one open", () => {
    const time = clock();
    const polls = new Polls(time.now);
    const { id } = started(polls);
    time.advance(5 * 60_000 - 1);
    expect(polls.closeExpired()).toEqual([]);
    time.advance(1);
    expect(polls.closeExpired().map((poll) => poll.id)).toEqual([id]);
    expect(polls.closeExpired()).toEqual([]);

    polls.create(host, { ...music, minutes: null });
    time.advance(24 * 60 * 60_000);
    expect(polls.closeExpired()).toEqual([]);
    expect(polls.open).not.toBeNull();
  });

  test("clears a poll some hours after it closes, counted from then, and never an open one", () => {
    const { now, advance } = clock();
    const { polls, id } = started(new Polls(now));
    advance(2 * CLOSED_POLL_LIFETIME_MS);
    expect(polls.prune()).toBe(false);
    polls.close(id);
    advance(CLOSED_POLL_LIFETIME_MS - 1);
    expect(polls.prune()).toBe(false);
    advance(1);
    expect(polls.prune()).toBe(true);
    expect(polls.viewFor("emma")).toEqual([]);
  });

  test("a restart leaves out polls that ran out while it was off", () => {
    const { now, advance } = clock();
    const { polls, id } = started(new Polls(now));
    polls.close(id);
    const saved = polls.toSnapshot();
    advance(CLOSED_POLL_LIFETIME_MS);
    const restored = new Polls(now);
    restored.restore(saved);
    expect(restored.viewFor("emma")).toEqual([]);
  });

  test("keeps only the latest polls", () => {
    const polls = new Polls();
    for (let i = 0; i < MAX_KEPT_POLLS + 3; i++) {
      const { id } = started(polls);
      polls.close(id);
    }
    expect(polls.viewFor(emma.seatId)).toHaveLength(MAX_KEPT_POLLS);
  });
});

describe("describeResult", () => {
  function closedWith(votes: number[]) {
    const { polls, id } = started();
    [emma, jack, liam].forEach((person, i) => votes[i] !== undefined && polls.vote(id, person.seatId, votes[i]!));
    return polls.close(id)!;
  }

  test("names the winner, a tie, or that nobody voted", () => {
    expect(describeResult(closedWith([0, 0, 1]))).toBe("Poll closed: 90s won (2 votes).");
    expect(describeResult(closedWith([2]))).toBe("Poll closed: Afrobeats won (1 vote).");
    expect(describeResult(closedWith([0, 1]))).toBe("Poll closed: a tie between 90s and Bollywood (1 vote each).");
    expect(describeResult(closedWith([]))).toBe("Poll closed: “Next hour?” got no votes.");
  });
});

describe("snapshot", () => {
  test("restores polls with their votes, so people can still change theirs", () => {
    const { polls, id } = started();
    polls.vote(id, emma.seatId, 1);
    const restored = new Polls();
    restored.restore(JSON.parse(JSON.stringify(polls.toSnapshot())));
    expect(restored.viewFor(emma.seatId)).toEqual(polls.viewFor(emma.seatId));
    expect(restored.vote(id, emma.seatId, 0)).toBe("counted");
    expect(counts(restored)).toEqual([1, 0, 0]);
  });

  test("drops votes for options that aren't there", () => {
    const { polls, id } = started();
    polls.vote(id, emma.seatId, 0);
    const snapshot = polls.toSnapshot();
    snapshot[0]!.votes.jack = 7;
    const restored = new Polls();
    restored.restore(snapshot);
    expect(counts(restored)).toEqual([1, 0, 0]);
  });
});

describe("questions", () => {
  const quiz: PollInput = {
    question: "Which gas depletes the ozone layer?",
    options: ["Carbon dioxide", "Methane", "CFCs"],
    minutes: 5,
    answer: { option: 2, explanation: "  They release chlorine.  " },
  };
  const answer = { option: 2, explanation: "They release chlorine." };

  function asked() {
    const polls = new Polls();
    const created = polls.create(host, quiz);
    if (!created.ok) throw new Error(created.reason);
    return { polls, id: created.poll.id, viewOf: (seatId: string) => polls.viewFor(seatId)[0]! };
  }

  test("keeps the answer back until a person has answered", () => {
    const { polls, id, viewOf } = asked();
    expect(viewOf(emma.seatId)).toMatchObject({ kind: "question", answer: null, canVote: true });
    expect(polls.vote(id, emma.seatId, 0)).toBe("counted");
    expect(viewOf(emma.seatId)).toMatchObject({ answer, myVote: 0, canVote: false });
    expect(viewOf(jack.seatId)).toMatchObject({ answer: null, canVote: true });
  });

  test("hides how many chose each option until it closes, but not how many answered", () => {
    const { polls, id, viewOf } = asked();
    polls.vote(id, emma.seatId, 2);
    expect(viewOf(emma.seatId).options.map((option) => option.votes)).toEqual([null, null, null]);
    expect(viewOf(jack.seatId).totalVotes).toBe(1);
    polls.close(id);
    expect(viewOf(jack.seatId)).toMatchObject({ answer, options: [{ votes: 0 }, { votes: 0 }, { votes: 1 }] });
  });

  test("takes only the first answer, and none from whoever asked", () => {
    const { polls, id, viewOf } = asked();
    polls.vote(id, emma.seatId, 0);
    expect(polls.vote(id, emma.seatId, 2)).toBe("already-answered");
    expect(viewOf(emma.seatId).myVote).toBe(0);
    expect(polls.vote(id, host.seatId, 2)).toBe("own-question");
    expect(viewOf(host.seatId)).toMatchObject({ answer: null, canVote: false });
  });

  test("needs the answer to be one of the options, and a short explanation", () => {
    const polls = new Polls();
    const refused = { ok: false, reason: "invalid-answer" } as const;
    for (const option of [3, -1, 0.5]) expect(polls.create(host, { ...quiz, answer: { option, explanation: "" } })).toEqual(refused);
    expect(polls.create(host, { ...quiz, answer: { option: 0, explanation: "x".repeat(MAX_EXPLANATION_LENGTH + 1) } })).toEqual(refused);
  });

  test("the closing line gives the answer and how many got it", () => {
    const { polls, id } = asked();
    polls.vote(id, emma.seatId, 2);
    polls.vote(id, jack.seatId, 1);
    expect(describeResult(polls.close(id)!)).toBe("Question closed: the answer to “Which gas depletes the ozone layer?” is CFCs. 1 of 2 got it right.");
    const unanswered = asked();
    expect(describeResult(unanswered.polls.close(unanswered.id)!)).toEndWith("is CFCs. Nobody answered.");
  });

  test("survives a restart, and polls saved before questions existed stay polls", () => {
    const { polls, id, viewOf } = asked();
    polls.vote(id, emma.seatId, 1);
    const restored = new Polls();
    restored.restore(JSON.parse(JSON.stringify(polls.toSnapshot())));
    expect(restored.viewFor(emma.seatId)[0]!).toEqual(viewOf(emma.seatId));

    const older = started().polls.toSnapshot();
    delete older[0]!.answer;
    restored.restore(older);
    expect(restored.viewFor(emma.seatId)[0]).toMatchObject({ kind: "poll", answer: null });
  });
});
