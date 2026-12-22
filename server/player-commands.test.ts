import { describe, expect, test } from "bun:test";
import { Playback } from "./playback";
import { applyPlayerCommand, parsePlayerCommand } from "./player-commands";
import { TrackQueue } from "./queue";

const json = (value: unknown) => JSON.stringify(value);

describe("parsePlayerCommand", () => {
  test("accepts well-formed commands", () => {
    expect(parsePlayerCommand(json({ type: "ready" }))).toEqual({ type: "ready" });
    expect(parsePlayerCommand(json({ type: "ended", trackId: "t1" }))).toEqual({ type: "ended", trackId: "t1" });
    expect(parsePlayerCommand(json({ type: "mode", mode: "youtube-music" }))).toEqual({ type: "mode", mode: "youtube-music" });
    expect(parsePlayerCommand(json({ type: "shared-qr", enabled: false }))).toEqual({ type: "shared-qr", enabled: false });
    expect(parsePlayerCommand(json({ type: "volume", volume: 65 }))).toEqual({ type: "volume", volume: 65 });
    expect(
      parsePlayerCommand(json({ type: "progress", trackId: "t1", positionSeconds: 4.2, durationSeconds: 180, paused: false })),
    ).toEqual({ type: "progress", trackId: "t1", positionSeconds: 4.2, durationSeconds: 180, paused: false });
  });

  test.each([
    ["not json", "{"],
    ["a bare value", json(42)],
    ["an unknown type", json({ type: "delete-everything", trackId: "t1" })],
    ["a track command without a track", json({ type: "skip" })],
    ["an unknown mode", json({ type: "mode", mode: "spotify" })],
    ["a shared-qr toggle without a boolean", json({ type: "shared-qr", enabled: "yes" })],
    ["a volume above 100", json({ type: "volume", volume: 101 })],
    ["a fractional volume", json({ type: "volume", volume: 50.5 })],
    ["negative progress", json({ type: "progress", trackId: "t1", positionSeconds: -1, durationSeconds: 1, paused: false })],
    ["non-numeric progress", json({ type: "progress", trackId: "t1", positionSeconds: "5", durationSeconds: 1, paused: false })],
  ])("rejects %s", (_label, raw) => {
    expect(parsePlayerCommand(raw)).toBeNull();
  });
});

describe("song-limit command", () => {
  test("accepts whole minutes from 0 to 180", () => {
    expect(parsePlayerCommand(JSON.stringify({ type: "song-limit", minutes: 15 }))).toEqual({ type: "song-limit", minutes: 15 });
    expect(parsePlayerCommand(JSON.stringify({ type: "song-limit", minutes: 0 }))).toEqual({ type: "song-limit", minutes: 0 });
  });

  test("refuses anything else", () => {
    for (const minutes of [-1, 181, 2.5, "15", null]) {
      expect(parsePlayerCommand(JSON.stringify({ type: "song-limit", minutes }))).toBeNull();
    }
  });
});

describe("applyPlayerCommand", () => {
  test.each([
    ["skip", "host"],
    ["ended", null],
    ["done", null],
  ] as const)("%s records the song as skipped by %p", (type, skippedBy) => {
    const queue = new TrackQueue();
    queue.add({ videoId: "vid00000001", title: "Song", channel: "A", embeddable: true }, { seatId: "emma", name: "Emma" });
    const playback = new Playback(queue);
    playback.startIfIdle();
    applyPlayerCommand({ type, trackId: playback.current!.track.id }, playback);
    expect(playback.history[0]?.skippedBy).toBe(skippedBy);
  });
});
