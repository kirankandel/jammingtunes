// Songs someone added past their queue cap. Each person's list is private and ordered; whenever
// they have room in the queue again, their next saved song goes in through the queue's normal add,
// so the fair order, the cap and the duplicate rule are enforced in one place.
import { randomUUID } from "node:crypto";
import { clampIndex, type QueuedTrack, type TrackQueue } from "./queue";
import type { VideoDetails } from "./youtube";

// Far more than anyone saves at a party, but bounded: every list is kept, saved to disk and sent
// with each room update, so one person adding songs in a loop mustn't grow it without end.
export const MAX_SAVED_PER_PERSON = 50;

export type SaveFailure = "already-saved" | "saved-full";
export type SaveResult = { ok: true; track: QueuedTrack } | { ok: false; reason: SaveFailure };

export interface RefillResult {
  promoted: QueuedTrack[];
  // Saved songs that someone else queued (or that is playing) before their turn came.
  dropped: QueuedTrack[];
}

export interface SavedList {
  seatId: string;
  name: string;
  tracks: readonly QueuedTrack[];
}

export class SavedForLater {
  readonly #bySeat = new Map<string, QueuedTrack[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  listFor(seatId: string): readonly QueuedTrack[] {
    return this.#bySeat.get(seatId) ?? [];
  }

  /** Every non-empty list, for the host to look over, in the order people first saved a song. */
  allLists(): SavedList[] {
    return [...this.#bySeat].map(([seatId, tracks]) => ({ seatId, name: tracks[0]!.addedBy.name, tracks }));
  }

  /** The saved song with this ID, whoever's list it is in. */
  find(trackId: string): QueuedTrack | null {
    for (const list of this.#bySeat.values()) {
      const track = list.find((saved) => saved.id === trackId);
      if (track) return track;
    }
    return null;
  }

  save(video: VideoDetails, addedBy: QueuedTrack["addedBy"]): SaveResult {
    const list = this.#bySeat.get(addedBy.seatId) ?? [];
    if (list.some((track) => track.videoId === video.videoId)) return { ok: false, reason: "already-saved" };
    if (list.length >= MAX_SAVED_PER_PERSON) return { ok: false, reason: "saved-full" };
    const track: QueuedTrack = { ...video, id: randomUUID(), addedBy, addedAt: this.#now() };
    this.#bySeat.set(addedBy.seatId, [...list, track]);
    return { ok: true, track };
  }

  remove(trackId: string, seatId: string): boolean {
    const list = this.listFor(seatId);
    const kept = list.filter((track) => track.id !== trackId);
    if (kept.length === list.length) return false;
    this.#setList(seatId, kept);
    return true;
  }

  move(trackId: string, seatId: string, direction: "up" | "down"): boolean {
    const list = [...this.listFor(seatId)];
    const from = list.findIndex((track) => track.id === trackId);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from === -1 || to < 0 || to >= list.length) return false;
    [list[from], list[to]] = [list[to]!, list[from]!];
    this.#setList(seatId, list);
    return true;
  }

  moveTo(trackId: string, seatId: string, position: number): boolean {
    const list = [...this.listFor(seatId)];
    const from = list.findIndex((track) => track.id === trackId);
    const to = clampIndex(position, list.length);
    if (from === -1 || from === to) return false;
    list.splice(to, 0, ...list.splice(from, 1));
    this.#setList(seatId, list);
    return true;
  }

  /** Puts a song at the front of its owner's list, so it is the next of theirs to go in. */
  putFirst(track: QueuedTrack): void {
    const { votes: _votes, pinned: _pinned, ...waiting } = track;
    this.#bySeat.set(track.addedBy.seatId, [waiting, ...this.listFor(track.addedBy.seatId)]);
  }

  /** Moves saved songs into the queue for everyone who has room again. */
  refill(queue: TrackQueue, playing: QueuedTrack | null): RefillResult {
    const result: RefillResult = { promoted: [], dropped: [] };
    for (const [seatId, list] of this.#bySeat) {
      const remaining = [...list];
      while (remaining.length > 0) {
        const next = remaining[0]!;
        if (next.videoId === playing?.videoId) {
          result.dropped.push(remaining.shift()!);
          continue;
        }
        const added = queue.add(next, next.addedBy, playing?.addedBy.seatId ?? null);
        if (added.ok) {
          result.promoted.push(added.track);
          remaining.shift();
        } else if (added.reason === "duplicate") {
          result.dropped.push(remaining.shift()!);
        } else {
          break;
        }
      }
      this.#setList(seatId, remaining);
    }
    return result;
  }

  // Used on ban, like the queue: whatever they saved goes with them.
  removeAllBy(seatId: string): void {
    this.#bySeat.delete(seatId);
  }

  renameOwner(seatId: string, name: string): void {
    const list = this.#bySeat.get(seatId);
    if (list) this.#bySeat.set(seatId, list.map((track) => ({ ...track, addedBy: { seatId, name } })));
  }

  clear(): void {
    this.#bySeat.clear();
  }

  toSnapshot(): QueuedTrack[] {
    return [...this.#bySeat.values()].flat();
  }

  restore(tracks: readonly QueuedTrack[] = []): void {
    this.#bySeat.clear();
    for (const track of tracks) {
      const list = this.#bySeat.get(track.addedBy.seatId) ?? [];
      if (list.length < MAX_SAVED_PER_PERSON) this.#bySeat.set(track.addedBy.seatId, [...list, track]);
    }
  }

  #setList(seatId: string, list: QueuedTrack[]): void {
    if (list.length === 0) this.#bySeat.delete(seatId);
    else this.#bySeat.set(seatId, list);
  }
}
