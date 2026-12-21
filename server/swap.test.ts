import { describe, expect, test } from "bun:test";
import { MAX_QUEUED_PER_PERSON, TrackQueue } from "./queue";
import { SavedForLater } from "./saved";
import { queueToSaved, savedToQueue } from "./swap";

const emma = { seatId: "seat-emma", name: "Emma" };
const jack = { seatId: "seat-jack", name: "Jack" };
const video = (n: number) => ({ videoId: `swp${String(n).padStart(8, "0")}`, title: `Song ${n}`, channel: "Artist", embeddable: true });

// Emma's Up next is full (songs 0..3) and she has songs 10 and 11 saved.
function emmaFull() {
  const queue = new TrackQueue();
  const saved = new SavedForLater();
  for (let i = 0; i < MAX_QUEUED_PER_PERSON; i++) queue.add(video(i), emma);
  saved.save(video(10), emma);
  saved.save(video(11), emma);
  return { queue, saved };
}
const queued = (queue: TrackQueue) => queue.tracks.map((t) => t.title);
const waiting = (saved: SavedForLater) => saved.listFor(emma.seatId).map((t) => t.title);
const idOf = (titles: { id: string; title: string }[], title: string) => titles.find((t) => t.title === title)!.id;

describe("savedToQueue", () => {
  test("swaps the saved song with the owner's last song in Up next", () => {
    const { queue, saved } = emmaFull();
    const result = savedToQueue(queue, saved, idOf([...saved.listFor(emma.seatId)], "Song 11"), emma.seatId, null);
    expect(result).toEqual({ ok: true });
    expect(queued(queue)).toEqual(["Song 0", "Song 1", "Song 2", "Song 11"]);
    expect(waiting(saved)).toEqual(["Song 3", "Song 10"]);
  });

  test("goes straight in when there is a free slot", () => {
    const queue = new TrackQueue();
    const saved = new SavedForLater();
    queue.add(video(0), emma);
    saved.save(video(10), emma);
    expect(savedToQueue(queue, saved, saved.listFor(emma.seatId)[0]!.id, emma.seatId, null)).toEqual({ ok: true });
    expect(queued(queue)).toEqual(["Song 0", "Song 10"]);
    expect(waiting(saved)).toEqual([]);
  });

  test("refuses a song someone else has queued, and changes nothing", () => {
    const { queue, saved } = emmaFull();
    queue.add(video(10), jack);
    const before = queued(queue);
    expect(savedToQueue(queue, saved, saved.listFor(emma.seatId)[0]!.id, emma.seatId, null)).toEqual({ ok: false, reason: "in-queue" });
    expect(queued(queue)).toEqual(before);
    expect(waiting(saved)).toEqual(["Song 10", "Song 11"]);
  });

  test("refuses another person's saved song", () => {
    const { queue, saved } = emmaFull();
    expect(savedToQueue(queue, saved, saved.listFor(emma.seatId)[0]!.id, jack.seatId, null)).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("queueToSaved", () => {
  test("the first saved song goes in, and the moved song leads the saved list", () => {
    const { queue, saved } = emmaFull();
    const refill = () => saved.refill(queue, null);
    expect(queueToSaved(queue, saved, idOf([...queue.tracks], "Song 3"), emma.seatId, refill)).toEqual({ ok: true });
    expect(queued(queue)).toEqual(["Song 0", "Song 1", "Song 2", "Song 10"]);
    expect(waiting(saved)).toEqual(["Song 3", "Song 11"]);
  });

  test("drops votes and pins when the song leaves Up next", () => {
    const { queue, saved } = emmaFull();
    queue.setOrder("vote", null);
    queue.vote(queue.tracks[0]!.id, jack.seatId, null);
    queueToSaved(queue, saved, queue.tracks[0]!.id, emma.seatId, () => saved.refill(queue, null));
    expect(saved.listFor(emma.seatId)[0]!.votes).toBeUndefined();
  });

  test("refuses with nothing saved to swap in, or someone else's song", () => {
    const queue = new TrackQueue();
    const saved = new SavedForLater();
    queue.add(video(0), emma);
    const refill = () => saved.refill(queue, null);
    expect(queueToSaved(queue, saved, queue.tracks[0]!.id, emma.seatId, refill)).toEqual({ ok: false, reason: "nothing-saved" });
    expect(queueToSaved(queue, saved, queue.tracks[0]!.id, jack.seatId, refill)).toEqual({ ok: false, reason: "not-found" });
    expect(queued(queue)).toEqual(["Song 0"]);
  });
});
