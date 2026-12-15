import { describe, expect, test } from "bun:test";
import { describeShoutOut, isCrowdPleaser, NEW_DAY_AFTER_QUIET_MS, ShoutOuts, type FinishedSong, type ShoutOut } from "./shout-outs";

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
    expect(shoutOuts.songEnded(song(emma, 0, { votedOff: true }))).toEqual([{ kind: "milestone", seatId: "emma", name: "Emma", songs: 5, allTime: false }]);
  });

  test("a quiet gap starts a new day: streaks, the favourite and today's songs start over", () => {
    let now = 0;
    const shoutOuts = new ShoutOuts(() => now);
    for (let n = 0; n < 3; n++) shoutOuts.songEnded(song(emma, 2));
    shoutOuts.songEnded(song(jack, 7, { listeners: 30 }));
    expect(shoutOuts.badges()).toEqual({ emma: ["on-fire"], jack: ["crowd-favourite"] });

    now += NEW_DAY_AFTER_QUIET_MS;
    expect(shoutOuts.badges()).toEqual({});
    shoutOuts.songEnded(song(emma, 2));
    expect(shoutOuts.badges()).toEqual({});
    for (let n = 0; n < 3; n++) shoutOuts.songEnded(song(emma, 0));
    expect(shoutOuts.songEnded(song(emma, 0))).toContainEqual({ kind: "milestone", seatId: "emma", name: "Emma", songs: 5, allTime: false });
  });

  test("a long night with songs playing never starts a new day", () => {
    let now = 0;
    const shoutOuts = new ShoutOuts(() => now);
    for (let n = 0; n < 12; n++) {
      shoutOuts.songEnded(song(emma, 2));
      now += 60 * 60 * 1000;
    }
    expect(onFire(shoutOuts)).toEqual(["emma"]);
  });

  test("big milestones count every song ever played here, across days", () => {
    let now = 0;
    const shoutOuts = new ShoutOuts(() => now);
    let fiftieth: ShoutOut[] = [];
    for (let n = 1; n <= 50; n++) {
      if (n % 10 === 1) now += NEW_DAY_AFTER_QUIET_MS;
      fiftieth = shoutOuts.songEnded(song(emma, 0));
    }
    expect(fiftieth).toEqual([
      { kind: "milestone", seatId: "emma", name: "Emma", songs: 10, allTime: false },
      { kind: "milestone", seatId: "emma", name: "Emma", songs: 50, allTime: true },
    ]);
  });

  test("an older saved session counts its songs as all-time, and stays on the same day", () => {
    const shoutOuts = new ShoutOuts(() => 0);
    shoutOuts.restore({ people: { emma: { name: "Emma", songs: 49, loves: 0, streak: 3 } }, favouriteSeatId: null });
    expect(shoutOuts.badges()).toEqual({ emma: ["on-fire"] });
    expect(shoutOuts.songEnded(song(emma, 0))).toContainEqual({ kind: "milestone", seatId: "emma", name: "Emma", songs: 50, allTime: true });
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
    expect(describeShoutOut({ kind: "milestone", ...emma, songs: 5, allTime: false })).toBe("Emma's 5th song today just played");
    expect(describeShoutOut({ kind: "milestone", ...emma, songs: 100, allTime: true })).toBe("Emma's 100th song here just played");
    expect(describeShoutOut({ kind: "milestone", ...emma, songs: 11, allTime: false })).toBe("Emma's 11th song today just played");
  });
});
