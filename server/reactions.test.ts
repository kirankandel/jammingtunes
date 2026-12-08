import { describe, expect, test } from "bun:test";
import { isReaction, ReactionLimiter, REACTION_INTERVAL_MS } from "./reactions";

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
