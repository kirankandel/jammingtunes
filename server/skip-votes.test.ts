import { describe, expect, test } from "bun:test";
import { SkipVotes, skipVotesNeeded } from "./skip-votes";

describe("skipVotesNeeded", () => {
  test("is half the guests online, rounded up, and never below two", () => {
    expect(skipVotesNeeded(0)).toBe(2);
    expect(skipVotesNeeded(1)).toBe(2);
    expect(skipVotesNeeded(3)).toBe(2);
    expect(skipVotesNeeded(5)).toBe(3);
    expect(skipVotesNeeded(8)).toBe(4);
  });
});

describe("SkipVotes", () => {
  test("counts each person once", () => {
    const votes = new SkipVotes();
    expect(votes.vote("track-1", "emma")).toBe(1);
    expect(votes.vote("track-1", "emma")).toBe(1);
    expect(votes.vote("track-1", "jack")).toBe(2);
    expect(votes.view("track-1", new Set(["emma", "jack", "liam", "mia"]))).toEqual({ count: 2, needed: 2, voterIds: ["emma", "jack"] });
  });

  test("starts over when the song changes", () => {
    const votes = new SkipVotes();
    votes.vote("track-1", "emma");
    expect(votes.view("track-2", new Set(["emma", "jack"])).count).toBe(0);
    expect(votes.vote("track-2", "jack")).toBe(1);
  });

  test("shows nothing when nothing is playing", () => {
    const votes = new SkipVotes();
    votes.vote("track-1", "emma");
    expect(votes.view(null, new Set(["emma", "jack"]))).toEqual({ count: 0, needed: 2, voterIds: [] });
  });

  test("forgets votes from people who left or were removed", () => {
    const votes = new SkipVotes();
    votes.vote("track-1", "emma");
    votes.vote("track-1", "jack");
    expect(votes.view("track-1", new Set(["jack", "liam", "mia"]))).toEqual({ count: 1, needed: 2, voterIds: ["jack"] });
  });
});
