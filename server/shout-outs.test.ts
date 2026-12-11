import { describe, expect, test } from "bun:test";
import { describeShoutOut, isCrowdPleaser, ShoutOuts, type FinishedSong, type ShoutOut } from "./shout-outs";

const emma = { seatId: "emma", name: "Emma" };
const jack = { seatId: "jack", name: "Jack" };

const streaks = (shoutOuts: ShoutOut[]) => shoutOuts.filter((s) => s.kind === "on-fire");
const onFire = (shoutOuts: ShoutOuts) => Object.keys(shoutOuts.badges()).filter((id) => shoutOuts.badges()[id]!.includes("on-fire"));

function song(who: { seatId: string; name: string }, loves: number, extra: Partial<FinishedSong> = {}): FinishedSong {
  return { ...who, loves, listeners: 4, votedOff: false, ...extra };
}

describe("isCrowdPleaser", () => {
  test("needs two loves in a small room", () => {
    expect(isCrowdPleaser({ loves: 1, listeners: 3 })).toBe(false);
    expect(isCrowdPleaser({ loves: 2, listeners: 3 })).toBe(true);
  });

  test("needs a quarter of a big room", () => {
    expect(isCrowdPleaser({ loves: 7, listeners: 30 })).toBe(false);
    expect(isCrowdPleaser({ loves: 8, listeners: 30 })).toBe(true);
  });
});

describe("ShoutOuts", () => {
  test("calls someone on fire after three crowd-pleasers, and again at five", () => {
    const shoutOuts = new ShoutOuts();
    expect(streaks(shoutOuts.songEnded(song(emma, 2)))).toEqual([]);
    expect(streaks(shoutOuts.songEnded(song(emma, 2)))).toEqual([]);
    expect(streaks(shoutOuts.songEnded(song(emma, 2)))).toEqual([{ kind: "on-fire", seatId: "emma", name: "Emma", streak: 3 }]);
    expect(onFire(shoutOuts)).toEqual(["emma"]);
    expect(streaks(shoutOuts.songEnded(song(emma, 2)))).toEqual([]);
    expect(streaks(shoutOuts.songEnded(song(emma, 2)))).toEqual([{ kind: "on-fire", seatId: "emma", name: "Emma", streak: 5 }]);
  });

  test("an ordinary song neither adds to the streak nor ends it", () => {
    const shoutOuts = new ShoutOuts();
    shoutOuts.songEnded(song(emma, 2));
    shoutOuts.songEnded(song(emma, 2));
    shoutOuts.songEnded(song(emma, 0));
    expect(streaks(shoutOuts.songEnded(song(emma, 2)))).toHaveLength(1);
  });

  test("only a song voted off ends the streak", () => {
    const shoutOuts = new ShoutOuts();
    for (let n = 0; n < 3; n++) shoutOuts.songEnded(song(emma, 2));
    shoutOuts.songEnded(song(emma, 3, { votedOff: true }));
    expect(onFire(shoutOuts)).toEqual([]);
  });

  test("the crowd favourite changes hands only when overtaken", () => {
    const shoutOuts = new ShoutOuts();
    expect(shoutOuts.songEnded(song(emma, 5, { listeners: 30 }))).toEqual([
      { kind: "crowd-favourite", seatId: "emma", name: "Emma", loves: 5 },
    ]);
    expect(shoutOuts.songEnded(song(jack, 5, { listeners: 30 }))).toEqual([]);
    expect(shoutOuts.songEnded(song(jack, 1, { listeners: 30 })).map((s) => s.kind)).toEqual(["crowd-favourite"]);
    expect(shoutOuts.badges()).toEqual({ jack: ["crowd-favourite"] });
  });

  test("marks song milestones whatever the reactions", () => {
    const shoutOuts = new ShoutOuts();
    for (let n = 0; n < 4; n++) shoutOuts.songEnded(song(emma, 0));
    expect(shoutOuts.songEnded(song(emma, 0, { votedOff: true }))).toEqual([{ kind: "milestone", seatId: "emma", name: "Emma", songs: 5 }]);
  });

  test("leaves out the host's songs and background music", () => {
    const shoutOuts = new ShoutOuts();
    for (let n = 0; n < 5; n++) expect(shoutOuts.songEnded(song({ seatId: "host", name: "Host" }, 9))).toEqual([]);
    expect(shoutOuts.badges()).toEqual({});
  });

  test("forgets a removed person, and survives a save and restore", () => {
    const shoutOuts = new ShoutOuts();
    for (let n = 0; n < 3; n++) shoutOuts.songEnded(song(emma, 2));
    shoutOuts.songEnded(song(jack, 7, { listeners: 30 }));
    const restored = new ShoutOuts();
    restored.restore(shoutOuts.toSnapshot());
    expect(restored.badges()).toEqual({ emma: ["on-fire"], jack: ["crowd-favourite"] });
    restored.forget("jack");
    expect(restored.badges()).toEqual({ emma: ["on-fire"] });
  });
});

describe("describeShoutOut", () => {
  test("reads naturally", () => {
    expect(describeShoutOut({ kind: "on-fire", ...emma, streak: 3 })).toBe("Emma is on fire: 3 crowd-pleasers in a row");
    expect(describeShoutOut({ kind: "on-fire", ...emma, streak: 5 })).toBe("Emma is still on fire: 5 crowd-pleasers in a row");
    expect(describeShoutOut({ kind: "crowd-favourite", ...emma, loves: 12 })).toBe("Emma is the crowd favourite, with 12 loves so far");
    expect(describeShoutOut({ kind: "milestone", ...emma, songs: 22 })).toBe("Emma's 22nd song just played");
    expect(describeShoutOut({ kind: "milestone", ...emma, songs: 11 })).toBe("Emma's 11th song just played");
  });
});
