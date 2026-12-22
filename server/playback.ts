import type { QueuedTrack, TrackQueue } from "./queue";

export type PlayMode = "embedded" | "youtube-music";

// Why a track is waiting on the host instead of playing in the built-in player.
export type HostActionReason = "youtube-music-mode" | "blocked-on-add" | "blocked-on-play";

export interface NowPlaying {
  track: QueuedTrack;
  status: "playing" | "paused" | "needs-host";
  reason: HostActionReason | null;
  positionSeconds: number;
  durationSeconds: number;
}

/**
 * Whether a progress report changed anything besides where the song is: a pause, a resume, a
 * different song. Only those need the full room sent; position ticks go out as a small message.
 */
export function changedBeyondPosition(before: NowPlaying | null, after: NowPlaying | null): boolean {
  if (!before || !after) return before !== after;
  return before.track.id !== after.track.id || before.status !== after.status || before.reason !== after.reason;
}

export interface Progress {
  positionSeconds: number;
  durationSeconds: number;
  paused: boolean;
}

// The host or a co-host pressed Skip, or enough guests voted to skip.
export type SkippedBy = "host" | "co-host" | "vote";

// "Recently played": enough to show the song and add it again, newest first.
export interface PlayedTrack {
  videoId: string;
  title: string;
  channel: string;
  addedBy: { seatId: string; name: string };
  playedAt: number;
  // Love reactions it got while playing; lets the list be sorted by the room's favourites.
  loves: number;
  // Null when it played out, was marked done, or reached the host's song limit.
  skippedBy: SkippedBy | null;
}

export const MAX_HISTORY = 10;

export interface PlaybackSnapshot {
  mode: PlayMode;
  current: NowPlaying | null;
  // Missing in sessions saved before history existed.
  history?: PlayedTrack[];
}

// Every command names the track it is about. Two "ended" events for one song (a double
// fire, or a second host tab) then advance once instead of silently skipping a track.
/** Where songs come from when the queue is empty: the host's background playlist. */
export interface FallbackSource {
  takeNext(): QueuedTrack | null;
}

export class Playback {
  readonly #queue: TrackQueue;
  #mode: PlayMode = "embedded";
  #current: NowPlaying | null = null;
  #history: PlayedTrack[] = [];
  readonly #now: () => number;
  readonly #fallback: FallbackSource | null;
  readonly #lovesFor: (videoId: string) => number;
  #onEnded: (song: PlayedTrack) => void = () => {};

  constructor(
    queue: TrackQueue,
    now: () => number = Date.now,
    fallback: FallbackSource | null = null,
    lovesFor: (videoId: string) => number = () => 0,
  ) {
    this.#queue = queue;
    this.#now = now;
    this.#fallback = fallback;
    this.#lovesFor = lovesFor;
  }

  onEnded(listener: (song: PlayedTrack) => void): void {
    this.#onEnded = listener;
  }

  get mode(): PlayMode {
    return this.#mode;
  }

  get current(): NowPlaying | null {
    return this.#current;
  }

  get history(): readonly PlayedTrack[] {
    return this.#history;
  }

  toSnapshot(): PlaybackSnapshot {
    return { mode: this.#mode, current: this.#current, history: [...this.#history] };
  }

  // Nothing can be playing right after a restart, so a restored song comes back paused
  // and resumes once the host presses Start.
  restore(snapshot: PlaybackSnapshot): void {
    this.#mode = snapshot.mode;
    this.#current = snapshot.current;
    // Older sessions kept more songs, and no love counts or skips.
    this.#history = (snapshot.history ?? [])
      .slice(0, MAX_HISTORY)
      .map((played) => ({ ...played, loves: played.loves ?? 0, skippedBy: played.skippedBy ?? null }));
    this.hostDisconnected();
  }

  // New session: the song stops, but the host's mode preference stays.
  clear(): void {
    this.#current = null;
    this.#history = [];
  }

  renameOwner(seatId: string, name: string): void {
    if (this.#current?.track.addedBy.seatId !== seatId) return;
    this.#current = { ...this.#current, track: { ...this.#current.track, addedBy: { seatId, name } } };
  }

  startIfIdle(): boolean {
    if (this.#current) return false;
    this.#advance();
    return this.#current !== null;
  }

  finish(trackId: string, skippedBy: SkippedBy | null = null): boolean {
    if (!this.#isCurrent(trackId)) return false;
    this.#advance(skippedBy);
    return true;
  }

  failToEmbed(trackId: string): boolean {
    if (!this.#isCurrent(trackId) || !this.#current) return false;
    this.#current = { ...this.#current, status: "needs-host", reason: "blocked-on-play" };
    return true;
  }

  report(trackId: string, progress: Progress): boolean {
    if (!this.#isCurrent(trackId) || !this.#current || this.#current.status === "needs-host") return false;
    this.#current = {
      ...this.#current,
      status: progress.paused ? "paused" : "playing",
      positionSeconds: progress.positionSeconds,
      durationSeconds: progress.durationSeconds,
    };
    return true;
  }

  /** True once the playing song has run for at least `limitSeconds`; a limit of 0 means none. */
  passedLimit(limitSeconds: number): boolean {
    return limitSeconds > 0 && this.#current !== null && this.#current.positionSeconds >= limitSeconds;
  }

  // The player went away mid-song: show it as paused rather than pretending it plays on.
  hostDisconnected(): boolean {
    if (this.#current?.status !== "playing") return false;
    this.#current = { ...this.#current, status: "paused" };
    return true;
  }

  setMode(mode: PlayMode): boolean {
    if (mode === this.#mode) return false;
    this.#mode = mode;
    if (this.#current) this.#current = this.#resolveStart(this.#current.track, this.#current);
    return true;
  }

  #advance(skippedBy: SkippedBy | null = null): void {
    if (this.#current) this.#onEnded(this.#record(this.#current.track, skippedBy));
    // Guests' songs always come first; background music only fills an empty queue.
    const next = this.#queue.takeNext() ?? this.#fallback?.takeNext() ?? null;
    this.#current = next ? this.#resolveStart(next) : null;
  }

  // A track that already failed in the built-in player stays with the host whatever the mode.
  #resolveStart(track: QueuedTrack, existing?: NowPlaying): NowPlaying {
    if (existing?.reason === "blocked-on-play") return existing;

    const reason: HostActionReason | null =
      this.#mode === "youtube-music" ? "youtube-music-mode" : track.embeddable ? null : "blocked-on-add";

    return {
      track,
      status: reason ? "needs-host" : "playing",
      reason,
      positionSeconds: existing?.positionSeconds ?? 0,
      durationSeconds: existing?.durationSeconds ?? 0,
    };
  }

  #record(track: QueuedTrack, skippedBy: SkippedBy | null): PlayedTrack {
    const { videoId, title, channel, addedBy } = track;
    const played = { videoId, title, channel, addedBy, playedAt: this.#now(), loves: this.#lovesFor(videoId), skippedBy };
    this.#history = [played, ...this.#history].slice(0, MAX_HISTORY);
    return played;
  }

  #isCurrent(trackId: string): boolean {
    return this.#current?.track.id === trackId;
  }
}
