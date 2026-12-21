import { describe, expect, test } from "bun:test";
import { fairInsertIndex, MAX_QUEUE_LENGTH, MAX_QUEUED_PER_PERSON, TrackQueue } from "./queue";

const kiran = { seatId: "seat-kiran", name: "Kiran" };
const sita = { seatId: "seat-sita", name: "Sita" };
const video = (n: number) => ({ videoId: `vid${String(n).padStart(8, "0")}`, title: `Song ${n}`, channel: "Artist", embeddable: true });

describe("TrackQueue", () => {
  test("adds tracks in order with who added them", () => {
    const queue = new TrackQueue(() => 1000);
    queue.add(video(1), kiran);
    queue.add(video(2), sita);
    expect(queue.tracks.map((t) => [t.title, t.addedBy.name, t.addedAt])).toEqual([
      ["Song 1", "Kiran", 1000],
      ["Song 2", "Sita", 1000],
    ]);
  });

  test("rejects a video that is already queued, whoever added it", () => {
    const queue = new TrackQueue();
    queue.add(video(1), kiran);
    expect(queue.add(video(1), sita)).toEqual({ ok: false, reason: "duplicate" });
  });

  test("stops at the maximum length", () => {
    const queue = new TrackQueue();
    for (let i = 0; i < MAX_QUEUE_LENGTH; i++) {
      const person = { seatId: `seat-${i}`, name: `Guest ${i}` };
      expect(queue.add(video(i), person).ok).toBe(true);
    }
    expect(queue.add(video(MAX_QUEUE_LENGTH), { seatId: "late", name: "Late" })).toEqual({ ok: false, reason: "queue-full" });
  });

  test("lets a guest remove only their own track", () => {
    const queue = new TrackQueue();
    const added = queue.add(video(1), kiran);
    if (!added.ok) throw new Error("expected add to succeed");

    expect(queue.remove(added.track.id, sita.seatId)).toBe(false);
    expect(queue.tracks).toHaveLength(1);
    expect(queue.remove(added.track.id, kiran.seatId)).toBe(true);
    expect(queue.tracks).toHaveLength(0);
  });

  test("takeNext hands out tracks in order and returns null when empty", () => {
    const queue = new TrackQueue();
    queue.add(video(1), kiran);
    queue.add(video(2), sita);
    expect(queue.takeNext()?.title).toBe("Song 1");
    expect(queue.takeNext()?.title).toBe("Song 2");
    expect(queue.takeNext()).toBeNull();
  });
});

describe("TrackQueue snapshot", () => {
  test("restore replaces the queue and clear empties it", () => {
    const original = new TrackQueue();
    original.add(video(1), kiran);
    original.add(video(2), sita);

    const restored = new TrackQueue();
    restored.add(video(9), kiran);
    restored.restore(JSON.parse(JSON.stringify(original.tracks)));
    expect(restored.tracks.map((t) => t.title)).toEqual(["Song 1", "Song 2"]);

    restored.clear();
    expect(restored.tracks).toHaveLength(0);
  });
});

describe("fair queue", () => {
  const mira = { seatId: "seat-mira", name: "Mira" };
  const host = { seatId: "host", name: "Host" };
  let n = 0;
  const add = (queue: TrackQueue, person: { seatId: string; name: string }, label: string, playing: string | null = null) =>
    queue.add({ videoId: `v${String(n++).padStart(10, "0")}`, title: label, channel: "A", embeddable: true }, person, playing);
  const order = (queue: TrackQueue) => queue.tracks.map((t) => t.title).join(" ");

  test("gives each person one song per round (the example from the plan)", () => {
    const queue = new TrackQueue();
    add(queue, sita, "S1");
    add(queue, sita, "S2");
    add(queue, sita, "S3");
    add(queue, kiran, "K1");
    expect(order(queue)).toBe("S1 K1 S2 S3");
    add(queue, mira, "M1");
    add(queue, mira, "M2");
    expect(order(queue)).toBe("S1 K1 M1 S2 M2 S3");
    add(queue, kiran, "K2");
    expect(order(queue)).toBe("S1 K1 M1 S2 M2 K2 S3");
  });

  test("with one person it is plain first-come order", () => {
    const queue = new TrackQueue();
    for (const label of ["A", "B", "C"]) add(queue, kiran, label);
    expect(order(queue)).toBe("A B C");
  });

  test("never moves songs that are already queued", () => {
    const queue = new TrackQueue();
    add(queue, sita, "S1");
    add(queue, sita, "S2");
    const before = queue.tracks.map((t) => t.id);
    add(queue, kiran, "K1");
    const after = queue.tracks.map((t) => t.id).filter((id) => before.includes(id));
    expect(after).toEqual(before);
  });

  test("the song playing now counts as its owner's song for this round", () => {
    const queue = new TrackQueue();
    add(queue, sita, "S1");
    add(queue, kiran, "K2", kiran.seatId);
    expect(order(queue)).toBe("S1 K2");
  });

  test("removing your own song gives up its place; nothing else is reshuffled", () => {
    const queue = new TrackQueue();
    add(queue, sita, "S1");
    add(queue, kiran, "K1");
    add(queue, sita, "S2");
    add(queue, kiran, "K2");
    const k1 = queue.tracks.find((t) => t.title === "K1")!;
    queue.remove(k1.id, kiran.seatId);
    expect(order(queue)).toBe("S1 S2 K2");
    add(queue, kiran, "K3");
    expect(order(queue)).toBe("S1 S2 K2 K3");
  });

  test("the host takes part in rounds like everyone else", () => {
    const queue = new TrackQueue();
    add(queue, host, "H1");
    add(queue, host, "H2");
    add(queue, sita, "S1");
    expect(order(queue)).toBe("H1 S1 H2");
  });

  test(`caps each person at ${MAX_QUEUED_PER_PERSON} queued songs, the host included`, () => {
    const queue = new TrackQueue();
    for (let i = 0; i < MAX_QUEUED_PER_PERSON; i++) expect(add(queue, host, `H${i}`).ok).toBe(true);
    expect(add(queue, host, "one too many")).toEqual({ ok: false, reason: "too-many-queued" });
    expect(add(queue, sita, "S1").ok).toBe(true);
  });

  test("fairInsertIndex appends to an empty queue", () => {
    expect(fairInsertIndex([], "anyone", null)).toBe(0);
  });
});

describe("host removal", () => {
  test("removes anyone's track", () => {
    const queue = new TrackQueue();
    const added = queue.add(video(1), sita);
    if (!added.ok) throw new Error("expected add");
    expect(queue.removeAny(added.track.id)).toBe(true);
    expect(queue.tracks).toHaveLength(0);
    expect(queue.removeAny(added.track.id)).toBe(false);
  });
});

describe("renameOwner", () => {
  test("updates the name on every song the person queued, and nobody else's", () => {
    const queue = new TrackQueue();
    queue.add(video(1), kiran);
    queue.add(video(2), sita);
    queue.add(video(3), kiran);
    queue.renameOwner(kiran.seatId, "Kiran K");
    expect(queue.tracks.map((t) => t.addedBy.name)).toEqual(["Kiran K", "Sita", "Kiran K"]);
  });
});

describe("removeAllBy", () => {
  test("removes every song by that person and reports how many", () => {
    const queue = new TrackQueue();
    queue.add(video(1), kiran);
    queue.add(video(2), sita);
    queue.add(video(3), kiran);
    expect(queue.removeAllBy(kiran.seatId)).toBe(2);
    expect(queue.tracks.map((t) => t.addedBy.name)).toEqual(["Sita"]);
  });
});

describe("TrackQueue.move", () => {
  const song = (n: number) => ({ videoId: `mv${String(n).padStart(9, "0")}`, title: `Song ${n}`, channel: "A", embeddable: true });

  function threeSongs() {
    const queue = new TrackQueue();
    ["emma", "jack", "liam"].forEach((seatId, n) => queue.add(song(n), { seatId, name: seatId }));
    return queue;
  }

  test("swaps a song with the one above or below", () => {
    const queue = threeSongs();
    const [first, second] = queue.tracks;
    expect(queue.move(second!.id, "up")).toBe(true);
    expect(queue.tracks.map((t) => t.title)).toEqual(["Song 1", "Song 0", "Song 2"]);
    expect(queue.move(first!.id, "down")).toBe(true);
    expect(queue.tracks.map((t) => t.title)).toEqual(["Song 1", "Song 2", "Song 0"]);
  });

  test("refuses to move past either end, or an unknown song", () => {
    const queue = threeSongs();
    expect(queue.move(queue.tracks[0]!.id, "up")).toBe(false);
    expect(queue.move(queue.tracks[2]!.id, "down")).toBe(false);
    expect(queue.move("nope", "up")).toBe(false);
    expect(queue.tracks.map((t) => t.title)).toEqual(["Song 0", "Song 1", "Song 2"]);
  });
});

describe("TrackQueue.moveTo", () => {
  const song = (n: number) => ({ videoId: `to${String(n).padStart(9, "0")}`, title: `Song ${n}`, channel: "A", embeddable: true });
  const titles = (queue: TrackQueue) => queue.tracks.map((t) => t.title);

  function fourSongs() {
    const queue = new TrackQueue();
    ["emma", "jack", "liam", "noah"].forEach((seatId, n) => queue.add(song(n), { seatId, name: seatId }));
    return queue;
  }

  test("moves a song straight to a slot, shifting the songs between", () => {
    const queue = fourSongs();
    expect(queue.moveTo(queue.tracks[3]!.id, 0)).toBe(true);
    expect(titles(queue)).toEqual(["Song 3", "Song 0", "Song 1", "Song 2"]);
    expect(queue.moveTo(queue.tracks[0]!.id, 2)).toBe(true);
    expect(titles(queue)).toEqual(["Song 0", "Song 1", "Song 3", "Song 2"]);
  });

  test("clamps past the end, and refuses the same slot or an unknown song", () => {
    const queue = fourSongs();
    expect(queue.moveTo(queue.tracks[0]!.id, 99)).toBe(true);
    expect(titles(queue)).toEqual(["Song 1", "Song 2", "Song 3", "Song 0"]);
    expect(queue.moveTo(queue.tracks[3]!.id, 3)).toBe(false);
    expect(queue.moveTo("nope", 0)).toBe(false);
  });
});

describe("TrackQueue.moveOwn", () => {
  const song = (n: number) => ({ videoId: `own${String(n).padStart(8, "0")}`, title: `Song ${n}`, channel: "A", embeddable: true });

  // Fair order puts these as: Emma 0, Jack 1, Emma 2, Jack 3, Emma 4.
  function roundRobin() {
    const queue = new TrackQueue();
    const emma = { seatId: "emma", name: "Emma" };
    const jack = { seatId: "jack", name: "Jack" };
    queue.add(song(0), emma);
    queue.add(song(2), emma);
    queue.add(song(4), emma);
    queue.add(song(1), jack);
    queue.add(song(3), jack);
    return queue;
  }
  const order = (queue: TrackQueue) => queue.tracks.map((t) => `${t.addedBy.name} ${t.title.slice(5)}`);

  test("swaps with the person's own neighbouring song, leaving others in place", () => {
    const queue = roundRobin();
    expect(order(queue)).toEqual(["Emma 0", "Jack 1", "Emma 2", "Jack 3", "Emma 4"]);
    const last = queue.tracks[4]!.id;
    expect(queue.moveOwn(last, "emma", "up")).toBe(true);
    expect(order(queue)).toEqual(["Emma 0", "Jack 1", "Emma 4", "Jack 3", "Emma 2"]);
    expect(queue.moveOwn(last, "emma", "up")).toBe(true);
    expect(order(queue)).toEqual(["Emma 4", "Jack 1", "Emma 0", "Jack 3", "Emma 2"]);
  });

  test("moves straight to a place among the person's own songs, leaving others in place", () => {
    const queue = roundRobin();
    expect(queue.moveOwnTo(queue.tracks[4]!.id, "emma", 0)).toBe(true);
    expect(order(queue)).toEqual(["Emma 4", "Jack 1", "Emma 0", "Jack 3", "Emma 2"]);
    expect(queue.moveOwnTo(queue.tracks[0]!.id, "emma", 99)).toBe(true);
    expect(order(queue)).toEqual(["Emma 0", "Jack 1", "Emma 2", "Jack 3", "Emma 4"]);
    expect(queue.moveOwnTo(queue.tracks[1]!.id, "emma", 0)).toBe(false);
  });

  test("refuses past their own first or last song, and other people's songs", () => {
    const queue = roundRobin();
    expect(queue.moveOwn(queue.tracks[0]!.id, "emma", "up")).toBe(false);
    expect(queue.moveOwn(queue.tracks[4]!.id, "emma", "down")).toBe(false);
    expect(queue.moveOwn(queue.tracks[1]!.id, "emma", "down")).toBe(false);
    expect(order(queue)).toEqual(["Emma 0", "Jack 1", "Emma 2", "Jack 3", "Emma 4"]);
  });
});

describe("queue orders", () => {
  const emma = { seatId: "emma", name: "Emma" };
  const jack = { seatId: "jack", name: "Jack" };
  const liam = { seatId: "liam", name: "Liam" };
  const titles = (queue: TrackQueue) => queue.tracks.map((t) => t.title);
  const idOf = (queue: TrackQueue, title: string) => queue.tracks.find((t) => t.title === title)!.id;

  // Round 1: Song 1 (Emma), Song 2 (Jack), Song 3 (Liam). Round 2: Song 4 (Emma), Song 5 (Jack).
  function twoRounds(): TrackQueue {
    let clock = 0;
    const queue = new TrackQueue(() => clock++);
    queue.add(video(1), emma);
    queue.add(video(2), jack);
    queue.add(video(3), liam);
    queue.add(video(4), emma);
    queue.add(video(5), jack);
    return queue;
  }

  test("open order adds to the end, whoever already has songs waiting", () => {
    const queue = new TrackQueue();
    queue.setOrder("open", null);
    queue.add(video(1), emma);
    queue.add(video(2), emma);
    queue.add(video(3), jack);
    expect(titles(queue)).toEqual(["Song 1", "Song 2", "Song 3"]);
  });

  test("votes reorder songs within a round, never across rounds", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    expect(queue.vote(idOf(queue, "Song 3"), "emma", null)).toBe(true);
    expect(titles(queue)).toEqual(["Song 3", "Song 1", "Song 2", "Song 4", "Song 5"]);
    queue.vote(idOf(queue, "Song 5"), "liam", null);
    expect(titles(queue)).toEqual(["Song 3", "Song 1", "Song 2", "Song 5", "Song 4"]);
  });

  test("most-votes order lets a song pass earlier rounds, and taking the vote back restores the order", () => {
    const queue = twoRounds();
    queue.setOrder("top", null);
    const song5 = idOf(queue, "Song 5");
    expect(queue.vote(song5, "liam", null)).toBe(true);
    expect(titles(queue)).toEqual(["Song 5", "Song 1", "Song 2", "Song 3", "Song 4"]);
    queue.vote(song5, "liam", null);
    expect(titles(queue)).toEqual(["Song 1", "Song 2", "Song 3", "Song 4", "Song 5"]);
  });

  test("switching from most votes back to within turns gives one song per person per round again", () => {
    const queue = twoRounds();
    queue.setOrder("top", null);
    queue.vote(idOf(queue, "Song 5"), "liam", null);
    queue.setOrder("vote", null);
    // Song 5 now stands first among Jack's songs, so it takes his first turn and Song 2 his second.
    expect(titles(queue)).toEqual(["Song 5", "Song 1", "Song 3", "Song 2", "Song 4"]);
  });

  test("says when turns, not votes, keep a voted song back", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    const song5 = idOf(queue, "Song 5");
    queue.vote(song5, "liam", null);
    expect(queue.heldByTurns(song5, null)).toBe(true);
    const song3 = idOf(queue, "Song 3");
    queue.vote(song3, "emma", null);
    expect(queue.heldByTurns(song3, null)).toBe(false);
    queue.setOrder("top", null);
    expect(queue.heldByTurns(song5, null)).toBe(false);
  });

  test("guests can't swap their own songs in most-votes order either", () => {
    const queue = twoRounds();
    queue.setOrder("top", null);
    expect(queue.moveOwn(idOf(queue, "Song 4"), "emma", "up")).toBe(false);
  });

  test("a vote is one per person, can be taken back, and never on your own song", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    const song3 = idOf(queue, "Song 3");
    queue.vote(song3, "emma", null);
    expect(queue.vote(song3, "liam", null)).toBe(false);
    expect(queue.tracks.find((t) => t.id === song3)!.votes).toEqual(["emma"]);
    queue.vote(song3, "emma", null);
    expect(queue.tracks.find((t) => t.id === song3)!.votes).toEqual([]);
    expect(titles(queue)).toEqual(["Song 1", "Song 2", "Song 3", "Song 4", "Song 5"]);
  });

  test("votes only count in vote order", () => {
    const queue = twoRounds();
    expect(queue.vote(idOf(queue, "Song 3"), "emma", null)).toBe(false);
  });

  test("a song the host moves stays pinned while votes sort the rest, until unpinned", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    queue.move(idOf(queue, "Song 2"), "up", null);
    expect(titles(queue)).toEqual(["Song 2", "Song 1", "Song 3", "Song 4", "Song 5"]);
    queue.vote(idOf(queue, "Song 3"), "emma", null);
    expect(titles(queue)).toEqual(["Song 2", "Song 3", "Song 1", "Song 4", "Song 5"]);
    expect(queue.unpin(idOf(queue, "Song 2"), null)).toBe(true);
    expect(queue.tracks.some((t) => t.pinned)).toBe(false);
    expect(titles(queue)).toEqual(["Song 3", "Song 1", "Song 2", "Song 4", "Song 5"]);
  });

  test("switching away from votes keeps the order and lets go of pins", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    queue.move(idOf(queue, "Song 2"), "up", null);
    expect(queue.setOrder("fair", null)).toBe(true);
    expect(queue.setOrder("fair", null)).toBe(false);
    expect(titles(queue)).toEqual(["Song 2", "Song 1", "Song 3", "Song 4", "Song 5"]);
    expect(queue.tracks.some((t) => t.pinned)).toBe(false);
  });

  test("guests can't swap their own songs in vote order", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    expect(queue.moveOwn(idOf(queue, "Song 4"), "emma", "up")).toBe(false);
  });

  test("a banned person's votes go with them", () => {
    const queue = twoRounds();
    queue.setOrder("vote", null);
    queue.vote(idOf(queue, "Song 3"), "emma", null);
    queue.removeAllBy("emma");
    expect(queue.tracks.every((t) => !t.votes?.includes("emma"))).toBe(true);
  });
});
