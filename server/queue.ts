import { randomUUID } from "node:crypto";
import type { VideoDetails } from "./youtube";

export interface QueuedTrack extends VideoDetails {
  id: string;
  addedBy: { seatId: string; name: string };
  addedAt: number;
}

export type AddFailure = "duplicate" | "queue-full" | "too-many-queued";
export type AddResult = { ok: true; track: QueuedTrack } | { ok: false; reason: AddFailure };

export const MAX_QUEUE_LENGTH = 200;
// Per person, the host included: with rounds nobody can block others, but without a cap one
// person could still fill the far end of the queue with hours of songs.
export const MAX_QUEUED_PER_PERSON = 4;

// The fairness rule: each person gets one song per round. A new song goes into the earliest
// round where its owner has no song yet, behind everyone already in that round. Existing songs
// never move, and rounds are derived from the order each time, so removals, seat moves and
// restores can't leave them stale.
//
// `playingSeatId` is whoever's song is playing now: it counts as their song for the current
// round, so they can't use the gap to jump straight back in.
export function fairInsertIndex(tracks: readonly QueuedTrack[], seatId: string, playingSeatId: string | null): number {
  const songsSoFar = new Map<string, number>();
  if (playingSeatId) songsSoFar.set(playingSeatId, 1);

  const rounds = tracks.map((track) => {
    const owner = track.addedBy.seatId;
    const round = songsSoFar.get(owner) ?? 0;
    songsSoFar.set(owner, round + 1);
    return round;
  });

  const newRound = songsSoFar.get(seatId) ?? 0;
  const index = rounds.findIndex((round) => round > newRound);
  return index === -1 ? tracks.length : index;
}

export class TrackQueue {
  readonly #tracks: QueuedTrack[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get tracks(): readonly QueuedTrack[] {
    return this.#tracks;
  }

  add(video: VideoDetails, addedBy: QueuedTrack["addedBy"], playingSeatId: string | null = null): AddResult {
    if (this.#tracks.length >= MAX_QUEUE_LENGTH) return { ok: false, reason: "queue-full" };
    if (this.#tracks.some((track) => track.videoId === video.videoId)) return { ok: false, reason: "duplicate" };
    const queuedByPerson = this.#tracks.filter((track) => track.addedBy.seatId === addedBy.seatId).length;
    if (queuedByPerson >= MAX_QUEUED_PER_PERSON) return { ok: false, reason: "too-many-queued" };

    const track: QueuedTrack = { ...video, id: randomUUID(), addedBy, addedAt: this.#now() };
    this.#tracks.splice(fairInsertIndex(this.#tracks, addedBy.seatId, playingSeatId), 0, track);
    return { ok: true, track };
  }

  restore(tracks: readonly QueuedTrack[]): void {
    this.#tracks.splice(0, this.#tracks.length, ...tracks.slice(0, MAX_QUEUE_LENGTH));
  }

  clear(): void {
    this.#tracks.length = 0;
  }

  renameOwner(seatId: string, name: string): void {
    for (const [index, track] of this.#tracks.entries()) {
      if (track.addedBy.seatId === seatId) this.#tracks[index] = { ...track, addedBy: { seatId, name } };
    }
  }

  takeNext(): QueuedTrack | null {
    return this.#tracks.shift() ?? null;
  }

  // Guests may only pull their own tracks.
  remove(trackId: string, seatId: string): boolean {
    return this.#removeWhere((track) => track.id === trackId && track.addedBy.seatId === seatId);
  }

  // Host moderation: any track, whoever added it.
  removeAny(trackId: string): boolean {
    return this.#removeWhere((track) => track.id === trackId);
  }

  /** The host's override of the fair order: swaps a song with its neighbour. */
  move(trackId: string, direction: "up" | "down"): boolean {
    const from = this.#tracks.findIndex((track) => track.id === trackId);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from === -1 || to < 0 || to >= this.#tracks.length) return false;
    [this.#tracks[from], this.#tracks[to]] = [this.#tracks[to]!, this.#tracks[from]!];
    return true;
  }

  /**
   * A guest's own reorder: swaps the song with that person's previous or next song, so their
   * order changes but every slot (and everyone else's turn) stays where it was.
   */
  moveOwn(trackId: string, seatId: string, direction: "up" | "down"): boolean {
    const own = this.#tracks.flatMap((track, index) => (track.addedBy.seatId === seatId ? [index] : []));
    const at = own.findIndex((index) => this.#tracks[index]!.id === trackId);
    const other = direction === "up" ? at - 1 : at + 1;
    if (at === -1 || other < 0 || other >= own.length) return false;
    const [from, to] = [own[at]!, own[other]!];
    [this.#tracks[from], this.#tracks[to]] = [this.#tracks[to]!, this.#tracks[from]!];
    return true;
  }

  // Used on ban: everything the person queued goes with them.
  removeAllBy(seatId: string): number {
    const before = this.#tracks.length;
    this.#tracks.splice(0, before, ...this.#tracks.filter((track) => track.addedBy.seatId !== seatId));
    return before - this.#tracks.length;
  }

  #removeWhere(matches: (track: QueuedTrack) => boolean): boolean {
    const index = this.#tracks.findIndex(matches);
    if (index === -1) return false;
    this.#tracks.splice(index, 1);
    return true;
  }
}
