import { describe, expect, test } from "bun:test";
import { MAX_QUEUE_LENGTH, TrackQueue } from "./queue";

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
    for (let i = 0; i < MAX_QUEUE_LENGTH; i++) queue.add(video(i), kiran);
    expect(queue.add(video(MAX_QUEUE_LENGTH), kiran)).toEqual({ ok: false, reason: "queue-full" });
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
