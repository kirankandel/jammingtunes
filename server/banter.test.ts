import { describe, expect, test } from "bun:test";
import { Banter, exampleOf, BULK_ADD_SONGS, COOLDOWN_MS, GUEST_COOLDOWN_MS, type EndedSong } from "./banter";
import { LINES, type Occasion } from "./banter-lines";
import type { Reaction } from "./reactions";

const MINUTE = 60_000;
const emma = { seatId: "emma", name: "Emma" };
const host = { seatId: "host", name: "Host" };
const skipped: EndedSong = { videoId: "a", addedBy: emma, loves: 0, listeners: 4, skippedBy: "host", unplayable: false, positionSeconds: 90, reactions: { love: [], dislike: [], angry: [], laugh: ["jack"] } };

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

  test("the room voting off the host's song earns one", () => {
    expect(LINES.votedOff).toContain(room().banter.songEnded({ ...skipped, addedBy: host, skippedBy: "vote" })!.text);
  });

  test("so does the third pause in five minutes", () => {
    const { banter } = room();
    expect([banter.paused(), banter.paused()]).toEqual([null, null]);
    expect(LINES.pauses).toContain(banter.paused()!.text);
  });

  test("keeps quiet for a while after each line", () => {
    const { banter, wait } = room();
    expect(LINES.queueJump).toContain(banter.movedOwnSongUp()!.text);
    wait(COOLDOWN_MS - 1);
    expect(banter.movedOwnSongUp()).toBeNull();
    wait(1);
    expect(banter.movedOwnSongUp()).not.toBeNull();
  });

  test("uses every line once before any comes back", () => {
    const { banter, wait } = room();
    const heard = LINES.queueJump.map(() => {
      wait(COOLDOWN_MS);
      return banter.movedOwnSongUp()!.text;
    });
    expect(heard.sort()).toEqual([...LINES.queueJump].sort());
    wait(COOLDOWN_MS);
    expect(banter.movedOwnSongUp()).not.toBeNull();
  });
});

describe("banter about guests", () => {
  const votedOff = (videoId: string) => ({ ...skipped, videoId, skippedBy: "vote" }) as const;
  const aboutEmma = (occasion: Occasion) => LINES[occasion].map((line) => line.replaceAll("{name}", "Emma"));

  test("a song voted off, and two in a row, but not with one that played out between", () => {
    const { banter } = room();
    expect(aboutEmma("songVotedOff")).toContain(banter.songEnded(votedOff("a"))!.text);
    expect(banter.songEnded({ ...skipped, videoId: "b", skippedBy: null })).toBeNull();
    expect(aboutEmma("songVotedOff")).toContain(banter.songEnded(votedOff("c"))!.text);
    const line = banter.songEnded(votedOff("d"))!;
    expect(aboutEmma("guestVotedOff")).toContain(line.text);
    expect(line.about).toEqual(emma);
    expect(line.text).toContain("Emma");
    expect(line.text).not.toContain("{");
  });

  test("bringing back a song the room voted off, only for whoever did", () => {
    const { banter } = room();
    const jack = { seatId: "jack", name: "Jack" };
    banter.songEnded(votedOff("a"));
    banter.songEnded({ ...skipped, videoId: "b", skippedBy: null });
    expect(LINES.songVotedOff.map((line) => line.replaceAll("{name}", "Jack"))).toContain(banter.songEnded({ ...votedOff("a"), addedBy: jack })!.text);
    expect(aboutEmma("comeback")).toContain(banter.songEnded(votedOff("a"))!.text);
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
    const addPile = () => banter.addedSongs(emma, BULK_ADD_SONGS);
    expect(addPile()).not.toBeNull();
    wait(COOLDOWN_MS);
    expect(addPile()).toBeNull();
    wait(GUEST_COOLDOWN_MS - COOLDOWN_MS);
    expect(addPile()).not.toBeNull();
  });

  test("big moments never wait, and small ones keep quiet after them", () => {
    const { banter } = room();
    const moments = [
      () => banter.songEnded(votedOff("a")),
      () => banter.songEnded(votedOff("b")),
      () => banter.songEnded(votedOff("a")),
      () => banter.songEnded({ ...votedOff("c"), positionSeconds: 18 }),
      () => banter.songEnded({ ...votedOff("d"), addedBy: host }),
      () => banter.songEnded({ ...skipped, loves: 4 }),
      () => banter.quizFinished([{ name: "Jack", points: 1 }, { name: "Emma", points: 0 }], () => emma),
    ];
    for (const happen of moments) expect(happen()).not.toBeNull();
    expect(banter.addedSongs({ seatId: "jack", name: "Jack" }, BULK_ADD_SONGS)).toBeNull();
  });

  test("being quieter or busier than last time, with a capital wherever a sentence starts", () => {
    const { banter, wait } = room();
    for (const kind of ["wentQuiet", "cameAlive"] as const) {
      for (const _ of LINES[kind]) {
        wait(GUEST_COOLDOWN_MS);
        const { text, about } = banter.changedPace(emma, { kind, isYesterday: false })!;
        expect(about).toEqual(emma);
        expect(text).not.toMatch(/(^|[.?!] )last time|[a-z,] Last time|yesterday|\{/);
      }
    }
  });

  test("with one kind off, the other still works straight away", () => {
    const { banter } = room((who) => who === "guests");
    expect(banter.movedOwnSongUp()).toBeNull();
    expect(banter.quizFinished([{ name: "Jack", points: 1 }, { name: "Emma", points: 0 }], () => emma)).not.toBeNull();
  });
});

describe("banter about anyone", () => {
  const jack = { seatId: "jack", name: "Jack" };
  const by = (person: typeof emma, ...texts: string[]) => texts.map((text) => ({ ...person, text }));
  const isFrom = (occasion: Occasion, line: { text: string } | null, name = "Emma") =>
    line !== null && LINES[occasion].some((template) => template.replaceAll("{name}", name).replace(/\{seconds\}/g, "18") === line.text);
  const played = (videoId: string, reactions: Partial<EndedSong["reactions"]> = {}): EndedSong => ({
    ...skipped,
    videoId,
    skippedBy: null,
    reactions: { love: [], dislike: [], angry: [], laugh: [], ...reactions },
  });
  const reactTo = (banter: Banter, songs: number, reaction: Reaction) =>
    Array.from({ length: songs }, (_, n) => banter.reacted(emma, reaction, { videoId: `v${n}`, addedBy: jack })).at(-1)!;

  test("loving, disliking or skipping their own song, and a quick exit", () => {
    const own = { videoId: "a", addedBy: emma };
    expect(isFrom("ownLove", room().banter.reacted(emma, "love", own))).toBe(true);
    expect(isFrom("ownDislike", room().banter.reacted(emma, "dislike", own))).toBe(true);
    expect(room().banter.reacted(emma, "laugh", own)).toBeNull();
    expect(isFrom("ownSkip", room().banter.votedToSkip(emma, { id: "t", addedBy: emma }))).toBe(true);
    expect(isFrom("quickExit", room().banter.songEnded({ ...skipped, skippedBy: "vote", positionSeconds: 18 }))).toBe(true);
    expect(isFrom("songVotedOff", room().banter.songEnded({ ...skipped, skippedBy: "vote", positionSeconds: 31 }))).toBe(true);
  });

  test("the host skipping their own song", () => {
    expect(room().banter.songEnded({ ...skipped, addedBy: host })!.text).toMatch(/the host/i);
  });

  test("five messages in a row, or one in capitals", () => {
    const chatted = (...messages: ReturnType<typeof by>) => room().banter.chatted(messages);
    expect(isFrom("monologue", chatted(...by(jack, "hi"), ...by(emma, "a", "b", "c", "d", "e")))).toBe(true);
    expect(chatted(...by(emma, "a", "b"), ...by(jack, "c"), ...by(emma, "d", "e"))).toBeNull();
    expect(isFrom("shouting", chatted(...by(emma, "PLAY SOMETHING GOOD!")))).toBe(true);
    for (const quiet of ["LOL OK", "Play something good", "कृपया अर्को गीत बजाउनुहोस्"]) expect(chatted(...by(emma, quiet))).toBeNull();
  });

  test("disliking three songs in a row, or loving five", () => {
    expect(isFrom("hater", reactTo(room().banter, 3, "dislike"))).toBe(true);
    expect(isFrom("lovesEverything", reactTo(room().banter, 5, "love"))).toBe(true);
    const { banter } = room();
    expect(reactTo(banter, 2, "angry")).toBeNull();
    banter.reacted(emma, "love", { videoId: "x", addedBy: jack });
    expect(reactTo(banter, 2, "angry")).toBeNull();
  });

  test("a fourth change of heart about one song", () => {
    const { banter } = room();
    const song = { videoId: "a", addedBy: jack };
    for (const reaction of ["love", "dislike", "laugh"] as const) expect(banter.reacted(emma, reaction, song)).toBeNull();
    expect(isFrom("indecisive", banter.reacted(emma, "love", song))).toBe(true);
  });

  test("voting to skip, once per song, and the third song in fifteen minutes", () => {
    const { banter, wait } = room();
    const vote = (id: string) => banter.votedToSkip(emma, { id, addedBy: jack });
    expect(isFrom("skipVote", vote("a"))).toBe(true);
    wait(GUEST_COOLDOWN_MS);
    expect(vote("a")).toBeNull();
    expect(isFrom("skipVote", vote("b"))).toBe(true);
    wait(GUEST_COOLDOWN_MS);
    expect(isFrom("skipVotes", vote("c"))).toBe(true);
  });

  test("adding a pile of songs at once", () => {
    expect(room().banter.addedSongs(emma, BULK_ADD_SONGS - 1)).toBeNull();
    expect(isFrom("bulkAdd", room().banter.addedSongs(emma, BULK_ADD_SONGS))).toBe(true);
  });

  test("playing the same song again, being its only fan, or three that nobody noticed", () => {
    const { banter } = room();
    expect(banter.songEnded(played("a", { laugh: ["jack"] }))).toBeNull();
    expect(isFrom("onRepeat", banter.songEnded(played("a", { laugh: ["jack"] })))).toBe(true);
    expect(isFrom("onlyFan", room().banter.songEnded(played("a", { love: ["emma"] })))).toBe(true);
    expect(room().banter.songEnded(played("a", { love: ["emma", "jack"] }))).toBeNull();
    const quiet = room().banter;
    expect([quiet.songEnded(played("a")), quiet.songEnded(played("b"))]).toEqual([null, null]);
    expect(isFrom("noReaction", quiet.songEnded(played("c")))).toBe(true);
  });
});

describe("lines people didn't get", () => {
  test("never come back, until the host brings them back", () => {
    const { banter, wait } = room();
    const next = () => {
      wait(COOLDOWN_MS);
      return banter.movedOwnSongUp();
    };
    const [kept, ...others] = LINES.queueJump;
    for (const line of others) banter.retire(line);
    banter.clear();
    expect([next()!.line, next()!.line]).toEqual([kept!, kept!]);
    banter.retire(kept!);
    expect(next()).toBeNull();
    expect(banter.bringBack(others[0]!)).toBe(true);
    expect(banter.bringBack(others[0]!)).toBe(false);
    expect(next()!.line).toBe(others[0]!);
  });

  test("with none left, the silence doesn't use up the guest's turn", () => {
    const { banter } = room();
    for (const line of LINES.bulkAdd) banter.retire(line);
    expect(banter.addedSongs(emma, BULK_ADD_SONGS)).toBeNull();
    expect(banter.votedToSkip(emma, { id: "a", addedBy: host })).not.toBeNull();
  });

  test("a saved one that has since been reworded is forgotten", () => {
    const { banter } = room();
    const [retired, reported] = LINES.skips;
    banter.restore({ retired: [retired!, "An old wording."], reported: [{ line: reported!, seatIds: ["emma"] }, { line: "Another.", seatIds: ["emma"] }] });
    expect(banter.toSnapshot()).toEqual({ retired: [retired!], reported: [{ line: reported!, seatIds: ["emma"] }] });
  });

  test("stay in use while they wait for the host, counting each guest once", () => {
    const { banter, wait } = room();
    const [line, ...others] = LINES.queueJump;
    for (const other of others) banter.retire(other);
    for (const seatId of ["emma", "emma", "jack"]) banter.report(line!, seatId);
    banter.report(others[0]!, "emma");
    expect(banter.reported).toEqual([{ line: line!, seatIds: ["emma", "jack"] }]);
    expect(banter.movedOwnSongUp()!.line).toBe(line!);
    expect([banter.keep(line!), banter.keep(line!)]).toEqual([true, false]);
    wait(COOLDOWN_MS);
    expect(banter.movedOwnSongUp()!.line).toBe(line!);
    banter.report(line!, "emma");
    banter.retire(line!);
    expect(banter.reported).toEqual([]);
  });

  test("are listed without a real name or any gaps", () => {
    for (const line of Object.values(LINES).flat()) expect(exampleOf(line)).not.toMatch(/\{|(^|[.?!] )(someone|yesterday)/);
  });
});

describe("the lines", () => {
  const perKind = Object.entries(LINES) as [Occasion, readonly string[]][];

  test("there are plenty of each, all different and short enough to float over the video", () => {
    for (const [occasion, lines] of perKind) {
      expect([occasion, lines.length >= 15]).toEqual([occasion, true]);
      expect(new Set(lines).size).toBe(lines.length);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(130);
    }
  });

  test("only ask for details their occasion has", () => {
    const hostOnly = new Set<Occasion>(["skips", "lovedSkip", "queueJump", "votedOff", "pauses"]);
    const extra: Partial<Record<Occasion, string>> = { lovedSkip: "loves", asks: "wish", quickExit: "seconds", wentQuiet: "before", cameAlive: "before" };
    for (const [occasion, lines] of perKind) {
      const allowed = [...(hostOnly.has(occasion) ? [] : ["name"]), extra[occasion]];
      for (const line of lines) for (const [, detail] of line.matchAll(/\{(\w+)\}/g)) expect(allowed).toContain(detail);
    }
  });

  test("the host gets a capital only where a sentence starts", () => {
    const { banter, wait } = room();
    for (const _ of LINES.ownLove) {
      wait(COOLDOWN_MS);
      const { text, about } = banter.reacted(host, "love", { videoId: String(Math.random()), addedBy: host })!;
      expect(about).toBeNull();
      expect(text).toMatch(/the host/i);
      expect(text).not.toMatch(/(^|[.?!] )the host|[a-z,:] The host/);
    }
  });
});
