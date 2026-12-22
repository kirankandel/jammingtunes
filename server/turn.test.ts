import { describe, expect, test } from "bun:test";
import { describeTurn } from "../public/js/turn.js";

const song = (title: string, seatId: string) => ({ title, addedBy: { seatId } });
const FADED = song("Alan Walker - Faded (Official Video)", "emma");
const HELLO = song("Adele - Hello", "jack");

describe("describeTurn", () => {
  test("their song is playing, even with another of theirs queued", () => {
    const room = { nowPlaying: { track: FADED }, queue: [song("Another", "emma")] };
    expect(describeTurn(room, "emma")).toEqual({ state: "playing", title: "Your song is on", detail: "Alan Walker - Faded" });
  });

  test("their song is first in the queue", () => {
    const room = { nowPlaying: { track: HELLO }, queue: [FADED] };
    expect(describeTurn(room, "emma")).toEqual({ state: "next", title: "You're up next", detail: "Alan Walker - Faded" });
  });

  test.each([
    [1, "Alan Walker - Faded plays after 1 song"],
    [3, "Alan Walker - Faded plays after 3 songs"],
  ])("%d queued ahead of their first song", (ahead, detail) => {
    const room = { nowPlaying: null, queue: [...Array(ahead).fill(HELLO), FADED, song("Another", "emma")] };
    expect(describeTurn(room, "emma")).toEqual({ state: "waiting", title: "You're up soon", detail });
  });

  test("nothing of theirs queued invites them to add a song", () => {
    const none = { state: "none", title: "Pick a song", detail: "Search for one or paste a YouTube link" } as const;
    expect(describeTurn({ nowPlaying: { track: HELLO }, queue: [HELLO] }, "emma")).toEqual(none);
    expect(describeTurn({ nowPlaying: null, queue: [] }, "emma")).toEqual(none);
  });
});
