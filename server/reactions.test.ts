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
  test("keeps one reaction per person, replacing it when they choose another", () => {
    const tally = new ReactionTally();
    expect(tally.set("video-1", "love", "emma")).toBe(true);
    expect(tally.set("video-1", "love", "emma")).toBe(false);
    tally.set("video-1", "love", "jack");
    expect(tally.set("video-1", "laugh", "emma")).toBe(true);
    expect(tally.view("video-1")).toEqual({ love: ["jack"], dislike: [], angry: [], laugh: ["emma"] });
  });

  test("keeps each song's reactions, so a replay carries them over", () => {
    const tally = new ReactionTally();
    tally.set("video-1", "love", "emma");
    tally.set("video-2", "angry", "jack");
    expect(tally.view("video-2")).toEqual({ love: [], dislike: [], angry: ["jack"], laugh: [] });
    expect(tally.view("video-1").love).toEqual(["emma"]);
    expect(tally.view(null).love).toEqual([]);
  });
});
