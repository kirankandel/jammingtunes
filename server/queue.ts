import { randomUUID } from "node:crypto";
import type { VideoDetails } from "./youtube";

export interface QueuedTrack extends VideoDetails {
  id: string;
  addedBy: { seatId: string; name: string };
  addedAt: number;
}

export type AddFailure = "duplicate" | "queue-full";
export type AddResult = { ok: true; track: QueuedTrack } | { ok: false; reason: AddFailure };

export const MAX_QUEUE_LENGTH = 200;

export class TrackQueue {
  readonly #tracks: QueuedTrack[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get tracks(): readonly QueuedTrack[] {
    return this.#tracks;
  }

  add(video: VideoDetails, addedBy: QueuedTrack["addedBy"]): AddResult {
    if (this.#tracks.length >= MAX_QUEUE_LENGTH) return { ok: false, reason: "queue-full" };
    if (this.#tracks.some((track) => track.videoId === video.videoId)) return { ok: false, reason: "duplicate" };

    const track: QueuedTrack = { ...video, id: randomUUID(), addedBy, addedAt: this.#now() };
    // Plain first-come order for now; Step 5 replaces this with the fairness rule.
    this.#tracks.push(track);
    return { ok: true, track };
  }

  restore(tracks: readonly QueuedTrack[]): void {
    this.#tracks.splice(0, this.#tracks.length, ...tracks.slice(0, MAX_QUEUE_LENGTH));
  }

  clear(): void {
    this.#tracks.length = 0;
  }

  takeNext(): QueuedTrack | null {
    return this.#tracks.shift() ?? null;
  }

  // Guests may only pull their own tracks; host moderation arrives with the host panel.
  remove(trackId: string, seatId: string): boolean {
    const index = this.#tracks.findIndex((track) => track.id === trackId && track.addedBy.seatId === seatId);
    if (index === -1) return false;
    this.#tracks.splice(index, 1);
    return true;
  }
}
