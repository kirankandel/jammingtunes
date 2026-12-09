import { describe, expect, test } from "bun:test";
import { isReaction, ReactionLimiter, ReactionTally, REACTION_INTERVAL_MS } from "./reactions";

describe("isReaction", () => {
  test("accepts the four reactions only", () => {
    for (const kind of ["love", "dislike", "angry", "laugh"]) expect(isReaction(kind)).toBe(true);
    for (const kind of ["like", "", null, 3, "LOVE"]) expect(isReaction(kind)).toBe(false);
  });
});

describe("ReactionLimiter", () => {
  test("allows one reaction per person per interval", () => {
    let now = 0;
    const limiter = new ReactionLimiter(() => now);
    expect(limiter.allow("emma")).toBe(true);
    expect(limiter.allow("emma")).toBe(false);
    expect(limiter.allow("jack")).toBe(true);
    now += REACTION_INTERVAL_MS;
    expect(limiter.allow("emma")).toBe(true);
  });
});

describe("ReactionTally", () => {
  test("counts each person once per reaction", () => {
    const tally = new ReactionTally();
    tally.add("track-1", "love", "emma");
    tally.add("track-1", "love", "emma");
    tally.add("track-1", "love", "jack");
    tally.add("track-1", "laugh", "emma");
    expect(tally.view("track-1")).toEqual({ love: ["emma", "jack"], dislike: [], angry: [], laugh: ["emma"] });
  });

  test("starts over with each song, and is empty when nothing plays", () => {
    const tally = new ReactionTally();
    tally.add("track-1", "love", "emma");
    expect(tally.view("track-2").love).toEqual([]);
    expect(tally.view(null).love).toEqual([]);
    tally.add("track-2", "angry", "jack");
    expect(tally.view("track-2")).toEqual({ love: [], dislike: [], angry: ["jack"], laugh: [] });
  });
});
