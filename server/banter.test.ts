import { describe, expect, test } from "bun:test";
import { Banter, COOLDOWN_MS, GUEST_COOLDOWN_MS, LINES } from "./banter";

const MINUTE = 60_000;
const emma = { seatId: "emma", name: "Emma" };
const host = { seatId: "host", name: "Host" };
const skipped = { videoId: "a", addedBy: emma, loves: 0, listeners: 4, skippedBy: "host", unplayable: false, positionSeconds: 90 } as const;

function room(mayTease: (who: "host" | "guests") => boolean = () => true) {
  let now = 1_000_000;
  const banter = new Banter(mayTease, () => now);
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
    expect(LINES.skips).toContain(banter.songEnded(skipped)!.text);
  });

  test("skipping a song the room loved says how many loved it", () => {
    expect(room().banter.songEnded({ ...skipped, loves: 4 })!.text).toContain("4");
  });

  test("leaves alone a co-host's skip, and a song that wouldn't play", () => {
    const { banter } = room();
    for (const song of [{ skippedBy: "co-host" }, { unplayable: true, addedBy: host }, { unplayable: true }, { skippedBy: null }] as const) {
      expect(banter.songEnded({ ...skipped, loves: 4, ...song })).toBeNull();
    }
  });

  test("the room voting off the host's song earns one; voting off a guest's doesn't", () => {
    const { banter } = room();
    expect(banter.songEnded({ ...skipped, skippedBy: "vote" })).toBeNull();
    expect(LINES.votedOff).toContain(banter.songEnded({ ...skipped, addedBy: host, skippedBy: "vote" })!.text);
  });

  test("so does the third pause in five minutes", () => {
    const { banter } = room();
    expect([banter.paused(), banter.paused()]).toEqual([null, null]);
    expect(LINES.pauses).toContain(banter.paused()!.text);
  });

  test("keeps quiet for a while after each line, then says something different", () => {
    const { banter, wait } = room();
    const first = banter.movedOwnSongUp();
    expect(LINES.queueJump).toContain(first!.text);
    expect(banter.movedOwnSongUp()).toBeNull();
    wait(COOLDOWN_MS);
    const second = banter.movedOwnSongUp();
    expect(LINES.queueJump).toContain(second!.text);
    expect(second!.text).not.toBe(first!.text);
  });
});

describe("banter about guests", () => {
  const votedOff = (videoId: string) => ({ ...skipped, videoId, skippedBy: "vote" }) as const;

  test("two songs in a row voted off, but not with one that played out between", () => {
    const { banter } = room();
    expect(banter.songEnded(votedOff("a"))).toBeNull();
    expect(banter.songEnded({ ...skipped, videoId: "b", skippedBy: null })).toBeNull();
    expect(banter.songEnded(votedOff("c"))).toBeNull();
    const line = banter.songEnded(votedOff("d"))!;
    expect(line.about).toEqual(emma);
    expect(line.text).toContain("Emma");
    expect(line.text).not.toContain("{");
  });

  test("bringing back a song the room voted off, only for whoever did", () => {
    const { banter } = room();
    const jack = { seatId: "jack", name: "Jack" };
    banter.songEnded(votedOff("a"));
    banter.songEnded({ ...skipped, videoId: "b", skippedBy: null });
    expect(banter.songEnded({ ...votedOff("a"), addedBy: jack })).toBeNull();
    expect(LINES.comeback.map((line) => line.replaceAll("{name}", "Emma"))).toContain(banter.songEnded(votedOff("a"))!.text);
  });

  test("asking for the same volume a third time in ten minutes", () => {
    const { banter } = room();
    expect([banter.askedForVolume(emma, "louder"), banter.askedForVolume(emma, "quieter"), banter.askedForVolume(emma, "louder")]).toEqual([null, null, null]);
    expect(banter.askedForVolume(emma, "louder")!.text).toContain("louder");
  });

  test("a quiz: zero points, or clearly last among four", () => {
    const finish = (...points: number[]) => room().banter.quizFinished(points.map((score, index) => ({ name: `P${index}`, points: score })), (name) => ({ seatId: name, name }));
    expect(finish(2, 0)!.about!.name).toBe("P1");
    expect(finish(3, 2, 2, 1)!.about!.name).toBe("P3");
    for (const points of [[0, 0], [0], [2, 1], [3, 2, 1, 1]]) expect(finish(...points)).toBeNull();
    expect(room().banter.quizFinished([{ name: "Emma", points: 1 }, { name: "Host", points: 0 }], () => undefined)).toBeNull();
  });

  test("leaves the same guest alone for longer", () => {
    const { banter, wait } = room();
    const scoredZero = () => banter.quizFinished([{ name: "Jack", points: 1 }, { name: "Emma", points: 0 }], () => emma);
    expect(scoredZero()).not.toBeNull();
    wait(COOLDOWN_MS);
    expect(scoredZero()).toBeNull();
    wait(GUEST_COOLDOWN_MS - COOLDOWN_MS);
    expect(scoredZero()).not.toBeNull();
  });

  test("with one kind off, the other still works straight away", () => {
    const { banter } = room((who) => who === "guests");
    expect(banter.movedOwnSongUp()).toBeNull();
    expect(banter.quizFinished([{ name: "Jack", points: 1 }, { name: "Emma", points: 0 }], () => emma)).not.toBeNull();
  });
});

describe("banter about anyone", () => {
  const jack = { seatId: "jack", name: "Jack" };
  const lines = (about: typeof emma) => [
    room().banter.reactedToOwnSong(about, "love"),
    room().banter.reactedToOwnSong(about, "dislike"),
    room().banter.skippedOwnSong(about),
    room().banter.songEnded({ ...skipped, addedBy: about, skippedBy: "vote", positionSeconds: 18 }),
    room().banter.chatted(about, ["jack", ...Array(5).fill(about.seatId)]),
  ];

  test("for their own song, a quick exit, or five messages in a row, by name", () => {
    for (const line of lines(emma)) {
      expect(line!.about).toEqual(emma);
      expect(line!.text).toContain("Emma");
      expect(line!.text).not.toMatch(/[{}]/);
    }
  });

  test("the host is called the host, with a capital only where a sentence starts", () => {
    for (const line of lines(host)) {
      expect(line!.about).toBeNull();
      expect(line!.text).toMatch(/the host/i);
      expect(line!.text).not.toMatch(/(^|\. )the host|[a-z,:] The host/);
    }
  });

  test("the host skipping their own song counts, and not as skipping someone else's", () => {
    expect(room().banter.songEnded({ ...skipped, addedBy: host })!.text).toMatch(/host/);
  });

  test("other reactions, a song that played for a while, and a real conversation pass", () => {
    const { banter } = room();
    expect(banter.reactedToOwnSong(emma, "laugh")).toBeNull();
    expect(banter.songEnded({ ...skipped, skippedBy: "vote", positionSeconds: 31 })).toBeNull();
    expect(banter.chatted(emma, ["emma", "emma", jack.seatId, "emma", "emma"])).toBeNull();
    expect(banter.chatted(emma, ["emma", "emma", "emma", "emma"])).toBeNull();
  });
});
