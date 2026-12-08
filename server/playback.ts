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

export interface Progress {
  positionSeconds: number;
  durationSeconds: number;
  paused: boolean;
}

export interface PlaybackSnapshot {
  mode: PlayMode;
  current: NowPlaying | null;
}

// Every command names the track it is about. Two "ended" events for one song (a double
// fire, or a second host tab) then advance once instead of silently skipping a track.
export class Playback {
  readonly #queue: TrackQueue;
  #mode: PlayMode = "embedded";
  #current: NowPlaying | null = null;

  constructor(queue: TrackQueue) {
    this.#queue = queue;
  }

  get mode(): PlayMode {
    return this.#mode;
  }

  get current(): NowPlaying | null {
    return this.#current;
  }

  toSnapshot(): PlaybackSnapshot {
    return { mode: this.#mode, current: this.#current };
  }

  // Nothing can be playing right after a restart, so a restored song comes back paused
  // and resumes once the host presses Start.
  restore(snapshot: PlaybackSnapshot): void {
    this.#mode = snapshot.mode;
    this.#current = snapshot.current;
    this.hostDisconnected();
  }

  // New session: the song stops, but the host's mode preference stays.
  clear(): void {
    this.#current = null;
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

  finish(trackId: string): boolean {
    if (!this.#isCurrent(trackId)) return false;
    this.#advance();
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

  #advance(): void {
    const next = this.#queue.takeNext();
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

  #isCurrent(trackId: string): boolean {
    return this.#current?.track.id === trackId;
  }
}
