// Songs someone added past their queue cap. Each person's list is private and ordered; whenever
// they have room in the queue again, their next saved song goes in through the queue's normal add,
// so the fair order, the cap and the duplicate rule are enforced in one place.
import { randomUUID } from "node:crypto";
import type { QueuedTrack, TrackQueue } from "./queue";
import type { VideoDetails } from "./youtube";

export const MAX_SAVED_PER_PERSON = 20;

export type SaveFailure = "already-saved" | "saved-full";
export type SaveResult = { ok: true; track: QueuedTrack } | { ok: false; reason: SaveFailure };

export interface RefillResult {
  promoted: QueuedTrack[];
  // Saved songs that someone else queued (or that is playing) before their turn came.
  dropped: QueuedTrack[];
}

// approved: set by the host; only checked while the host requires approval.
export interface SavedTrack extends QueuedTrack {
  approved?: boolean;
}

export interface SavedList {
  seatId: string;
  name: string;
  tracks: readonly SavedTrack[];
}

export class SavedForLater {
  readonly #bySeat = new Map<string, SavedTrack[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  listFor(seatId: string): readonly SavedTrack[] {
    return this.#bySeat.get(seatId) ?? [];
  }

  /** Every non-empty list, for the host to look over, in the order people first saved a song. */
  allLists(): SavedList[] {
    return [...this.#bySeat].map(([seatId, tracks]) => ({ seatId, name: tracks[0]!.addedBy.name, tracks }));
  }

  /** The saved song with this ID, whoever's list it is in. */
  find(trackId: string): SavedTrack | null {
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

  /** False when the song isn't saved or was already approved. */
  approve(trackId: string): boolean {
    const track = this.find(trackId);
    if (!track || track.approved) return false;
    const list = this.listFor(track.addedBy.seatId);
    this.#setList(track.addedBy.seatId, list.map((saved) => (saved.id === trackId ? { ...saved, approved: true } : saved)));
    return true;
  }

  /** Approves everything in one person's list; false when nothing was waiting. */
  approveAll(seatId: string): boolean {
    const list = this.listFor(seatId);
    if (list.every((track) => track.approved)) return false;
    this.#setList(seatId, list.map((track) => ({ ...track, approved: true })));
    return true;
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

  /**
   * Moves saved songs into the queue for everyone who has room again. For people whose songs need
   * approval, their first approved song goes in, and songs still waiting keep their place.
   */
  refill(queue: TrackQueue, playing: QueuedTrack | null, needsApproval: (seatId: string) => boolean = () => false): RefillResult {
    const result: RefillResult = { promoted: [], dropped: [] };
    for (const [seatId, list] of this.#bySeat) {
      const remaining = [...list];
      const requireApproval = needsApproval(seatId);
      for (;;) {
        const index = requireApproval ? remaining.findIndex((track) => track.approved) : remaining.length > 0 ? 0 : -1;
        if (index === -1) break;
        const next = remaining[index]!;
        if (next.videoId === playing?.videoId) {
          result.dropped.push(...remaining.splice(index, 1));
          continue;
        }
        const { videoId, title, channel, embeddable } = next;
        const added = queue.add({ videoId, title, channel, embeddable }, next.addedBy, playing?.addedBy.seatId ?? null);
        if (added.ok) {
          result.promoted.push(added.track);
          remaining.splice(index, 1);
        } else if (added.reason === "duplicate") {
          result.dropped.push(...remaining.splice(index, 1));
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

  toSnapshot(): SavedTrack[] {
    return [...this.#bySeat.values()].flat();
  }

  restore(tracks: readonly SavedTrack[] = []): void {
    this.#bySeat.clear();
    for (const track of tracks) {
      const list = this.#bySeat.get(track.addedBy.seatId) ?? [];
      if (list.length < MAX_SAVED_PER_PERSON) this.#bySeat.set(track.addedBy.seatId, [...list, track]);
    }
  }

  #setList(seatId: string, list: SavedTrack[]): void {
    if (list.length === 0) this.#bySeat.delete(seatId);
    else this.#bySeat.set(seatId, list);
  }
}
