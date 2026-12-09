import { randomUUID } from "node:crypto";
import type { QueuedTrack } from "./queue";
import type { VideoDetails } from "./youtube";

// The host's background music: a playlist that only plays when nobody has a song waiting, so it
// fills the quiet without ever getting ahead of a guest.

export interface BackgroundSnapshot {
  title: string;
  tracks: QueuedTrack[];
}

export interface BackgroundView {
  title: string;
  remaining: number;
}

export class BackgroundList {
  #title: string | null = null;
  #tracks: QueuedTrack[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Replaces whatever was loaded before. */
  load(title: string, videos: readonly VideoDetails[], addedBy: QueuedTrack["addedBy"]): void {
    this.#title = title;
    this.#tracks = videos.map((video) => ({ ...video, id: randomUUID(), addedBy, addedAt: this.#now() }));
  }

  takeNext(): QueuedTrack | null {
    const next = this.#tracks.shift() ?? null;
    if (this.#tracks.length === 0) this.#title = null;
    return next;
  }

  clear(): void {
    this.#title = null;
    this.#tracks = [];
  }

  view(): BackgroundView | null {
    return this.#title === null ? null : { title: this.#title, remaining: this.#tracks.length };
  }

  toSnapshot(): BackgroundSnapshot | null {
    return this.#title === null ? null : { title: this.#title, tracks: [...this.#tracks] };
  }

  restore(snapshot: BackgroundSnapshot | null | undefined): void {
    this.#title = snapshot?.title ?? null;
    this.#tracks = snapshot ? [...snapshot.tracks] : [];
  }
}
