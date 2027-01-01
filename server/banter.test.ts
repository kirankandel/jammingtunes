import { describe, expect, test } from "bun:test";
import { Banter, COOLDOWN_MS, LINES } from "./banter";

const MINUTE = 60_000;
const skipped = { seatId: "emma", loves: 0, listeners: 4, skippedBy: "host", unplayable: false } as const;

function room() {
  let now = 1_000_000;
  const banter = new Banter(() => now);
  return { banter, wait: (ms: number) => void (now += ms) };
}

describe("banter about the host", () => {
  test("three skips in ten minutes earn a line, three in an afternoon don't", () => {
    const { banter, wait } = room();
    expect(banter.songEnded(skipped)).toBeNull();
    wait(6 * MINUTE);
    expect(banter.songEnded(skipped)).toBeNull();
    wait(6 * MINUTE);
    expect(banter.songEnded(skipped)).toBeNull();
    wait(MINUTE);
    expect(LINES.skips).toContain(banter.songEnded(skipped)!);
  });

  test("skipping a song the room loved says how many loved it", () => {
    expect(room().banter.songEnded({ ...skipped, loves: 4 })).toContain("4");
  });

  test("leaves alone a co-host's skip, the host's own song, and one that wouldn't play", () => {
    const { banter } = room();
    for (const song of [{ skippedBy: "co-host" }, { seatId: "host" }, { unplayable: true }, { skippedBy: null }] as const) {
      expect(banter.songEnded({ ...skipped, loves: 4, ...song })).toBeNull();
    }
  });

  test("the room voting off the host's song earns one; voting off a guest's doesn't", () => {
    const { banter } = room();
    expect(banter.songEnded({ ...skipped, skippedBy: "vote" })).toBeNull();
    expect(LINES.votedOff).toContain(banter.songEnded({ ...skipped, seatId: "host", skippedBy: "vote" })!);
  });

  test("so does the third pause in five minutes", () => {
    const { banter } = room();
    expect([banter.paused(), banter.paused()]).toEqual([null, null]);
    expect(LINES.pauses).toContain(banter.paused()!);
  });

  test("keeps quiet for a while after each line, then says something different", () => {
    const { banter, wait } = room();
    const first = banter.movedOwnSongUp();
    expect(LINES.queueJump).toContain(first!);
    expect(banter.movedOwnSongUp()).toBeNull();
    wait(COOLDOWN_MS);
    const second = banter.movedOwnSongUp();
    expect(LINES.queueJump).toContain(second!);
    expect(second).not.toBe(first);
  });
});
