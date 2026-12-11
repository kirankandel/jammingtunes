import { describe, expect, test } from "bun:test";
import { MAX_QUEUED_PER_PERSON, TrackQueue } from "./queue";
import { MAX_SAVED_PER_PERSON, SavedForLater } from "./saved";

const emma = { seatId: "seat-emma", name: "Emma" };
const jack = { seatId: "seat-jack", name: "Jack" };
const video = (n: number) => ({ videoId: `vid${String(n).padStart(8, "0")}`, title: `Song ${n}`, channel: "Artist", embeddable: true });

function fullQueueFor(person: typeof emma): TrackQueue {
  const queue = new TrackQueue();
  for (let i = 0; i < MAX_QUEUED_PER_PERSON; i++) queue.add(video(i), person);
  return queue;
}

describe("SavedForLater", () => {
  test("keeps each person's songs in the order they were saved", () => {
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    saved.save(video(11), emma);
    saved.save(video(20), jack);
    expect(saved.listFor(emma.seatId).map((t) => t.title)).toEqual(["Song 10", "Song 11"]);
    expect(saved.listFor(jack.seatId).map((t) => t.title)).toEqual(["Song 20"]);
  });

  test("lists everyone's songs for the host, and finds a song by its ID in any list", () => {
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    const jacks = saved.save(video(20), jack);
    saved.save(video(11), emma);
    expect(saved.allLists().map((list) => [list.name, list.tracks.map((t) => t.title)])).toEqual([
      ["Emma", ["Song 10", "Song 11"]],
      ["Jack", ["Song 20"]],
    ]);
    expect(jacks.ok && saved.find(jacks.track.id)?.addedBy).toEqual(jack);
    expect(saved.find("nope")).toBeNull();
  });

  test("refuses a song already in the same person's list, and a list over the limit", () => {
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    expect(saved.save(video(10), emma)).toEqual({ ok: false, reason: "already-saved" });
    expect(saved.save(video(10), jack).ok).toBe(true);
    for (let i = 1; i < MAX_SAVED_PER_PERSON; i++) saved.save(video(100 + i), emma);
    expect(saved.save(video(999), emma)).toEqual({ ok: false, reason: "saved-full" });
  });

  test("nothing moves while the person's queue is full", () => {
    const queue = fullQueueFor(emma);
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    expect(saved.refill(queue, null).promoted).toEqual([]);
    expect(saved.listFor(emma.seatId)).toHaveLength(1);
  });

  test("while approval is required, only approved songs go in, and waiting ones keep their place", () => {
    const queue = new TrackQueue();
    const saved = new SavedForLater();
    const first = saved.save(video(10), emma);
    const second = saved.save(video(11), emma);
    if (!first.ok || !second.ok) throw new Error("setup");
    expect(saved.refill(queue, null, () => true).promoted).toEqual([]);
    expect(saved.approve(second.track.id)).toBe(true);
    expect(saved.approve(second.track.id)).toBe(false);
    expect(saved.refill(queue, null, () => true).promoted.map((t) => t.title)).toEqual(["Song 11"]);
    expect(queue.tracks[0]).not.toHaveProperty("approved");
    expect(saved.listFor(emma.seatId).map((t) => t.title)).toEqual(["Song 10"]);
  });

  test("approve all clears a person's waiting songs; with approval off, nothing waits", () => {
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    saved.save(video(11), emma);
    expect(saved.approveAll(emma.seatId)).toBe(true);
    expect(saved.approveAll(emma.seatId)).toBe(false);
    expect(saved.listFor(emma.seatId).every((t) => t.approved)).toBe(true);
    const unapproved = new SavedForLater();
    unapproved.save(video(20), jack);
    expect(unapproved.refill(new TrackQueue(), null).promoted.map((t) => t.title)).toEqual(["Song 20"]);
  });

  test("approval survives a save and restore", () => {
    const saved = new SavedForLater();
    const song = saved.save(video(10), emma);
    if (!song.ok) throw new Error("setup");
    saved.approve(song.track.id);
    const restored = new SavedForLater();
    restored.restore(saved.toSnapshot());
    expect(restored.listFor(emma.seatId)[0]?.approved).toBe(true);
  });

  test("the next saved song goes in when one of theirs leaves the queue", () => {
    const queue = fullQueueFor(emma);
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    saved.save(video(11), emma);
    const playing = queue.takeNext();

    const { promoted } = saved.refill(queue, playing);
    expect(promoted.map((t) => t.title)).toEqual(["Song 10"]);
    expect(queue.tracks.at(-1)?.title).toBe("Song 10");
    expect(saved.listFor(emma.seatId).map((t) => t.title)).toEqual(["Song 11"]);
  });

  test("a promoted song takes its fair place, not the front of the queue", () => {
    const queue = fullQueueFor(emma);
    queue.add(video(20), jack);
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    const playing = queue.takeNext();

    saved.refill(queue, playing);
    expect(queue.tracks.map((t) => t.addedBy.name)).toEqual(["Jack", "Emma", "Emma", "Emma", "Emma"]);
    expect(queue.tracks.at(-1)?.title).toBe("Song 10");
  });

  test("drops a saved song someone else queued or that is playing, and keeps going", () => {
    const queue = fullQueueFor(emma);
    queue.add(video(20), jack);
    const saved = new SavedForLater();
    saved.save(video(20), emma);
    saved.save(video(21), emma);
    saved.save(video(22), emma);
    const playing = { ...queue.takeNext()!, videoId: video(21).videoId };

    const { promoted, dropped } = saved.refill(queue, playing);
    expect(dropped.map((t) => t.title)).toEqual(["Song 20", "Song 21"]);
    expect(promoted.map((t) => t.title)).toEqual(["Song 22"]);
    expect(saved.listFor(emma.seatId)).toEqual([]);
  });

  test("a person can reorder and remove only their own saved songs", () => {
    const saved = new SavedForLater();
    const first = saved.save(video(10), emma);
    saved.save(video(11), emma);
    if (!first.ok) throw new Error("expected save to succeed");

    expect(saved.move(first.track.id, emma.seatId, "up")).toBe(false);
    expect(saved.move(first.track.id, emma.seatId, "down")).toBe(true);
    expect(saved.listFor(emma.seatId).map((t) => t.title)).toEqual(["Song 11", "Song 10"]);
    expect(saved.remove(first.track.id, jack.seatId)).toBe(false);
    expect(saved.remove(first.track.id, emma.seatId)).toBe(true);
    expect(saved.listFor(emma.seatId).map((t) => t.title)).toEqual(["Song 11"]);
  });

  test("survives a save and restore, and follows a rename", () => {
    const saved = new SavedForLater();
    saved.save(video(10), emma);
    saved.save(video(20), jack);
    saved.save(video(11), emma);

    const restored = new SavedForLater();
    restored.restore(saved.toSnapshot());
    restored.renameOwner(emma.seatId, "Em");
    expect(restored.listFor(emma.seatId).map((t) => [t.title, t.addedBy.name])).toEqual([
      ["Song 10", "Em"],
      ["Song 11", "Em"],
    ]);
    expect(restored.listFor(jack.seatId)).toHaveLength(1);
  });

  test("restores sessions saved before saved lists existed", () => {
    const saved = new SavedForLater();
    saved.restore(undefined);
    expect(saved.toSnapshot()).toEqual([]);
  });
});
