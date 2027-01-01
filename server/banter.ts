// Banter: now and then the room teases the host for overdoing it. It's always about what the host
// did, never who they are, and rare enough to stay funny.
import type { SkippedBy } from "./playback";
import { isCrowdPleaser } from "./shout-outs";

export const COOLDOWN_MS = 5 * 60_000;
const SKIPS = { count: 3, withinMs: 10 * 60_000 };
const PAUSES = { count: 3, withinMs: 5 * 60_000 };
const HOST_SEAT_ID = "host";

type Occasion = "skips" | "lovedSkip" | "queueJump" | "votedOff" | "pauses";

// {loves} is how many people loved the song.
export const LINES: Record<Occasion, readonly string[]> = {
  skips: [
    "Three skips in ten minutes. Is this a party or an audition?",
    "The host has skipped three songs. The skip button would like a break.",
    "Another skip. The host is clearly looking for something. Nobody knows what.",
  ],
  lovedSkip: [
    "{loves} people loved that one. The host did not.",
    "{loves} people were enjoying that. Were.",
    "The host just skipped a song {loves} people loved. Bold.",
  ],
  queueJump: [
    "The host's song has jumped the queue. Pure coincidence, surely.",
    "The host's song moved up. It must know somebody.",
    "The host's song just got a better seat. Lucky song.",
  ],
  votedOff: [
    "The room has reviewed the host's taste. It didn't go well.",
    "The host's own song, voted off. Democracy works.",
    "Even the host isn't safe from the skip vote.",
  ],
  pauses: [
    "Pause, play, pause. The host has found the button.",
    "Three pauses in five minutes. The song would like to finish its sentence.",
    "The host keeps pausing. Dramatic effect, we assume.",
  ],
};

export interface EndedSong {
  seatId: string;
  loves: number;
  listeners: number;
  skippedBy: SkippedBy | null;
  // It couldn't play here, so skipping it was the only thing to do.
  unplayable: boolean;
}

/** Each method takes something that happened and returns the line to post, or null to say nothing. */
export class Banter {
  #skips: number[] = [];
  #pauses: number[] = [];
  #lastLineAt: number | null = null;
  readonly #lastLines = new Map<Occasion, string>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  songEnded(song: EndedSong): string | null {
    const isHosts = song.seatId === HOST_SEAT_ID;
    if (song.skippedBy === "vote") return isHosts ? this.#say("votedOff") : null;
    if (song.skippedBy !== "host" || isHosts || song.unplayable) return null;
    this.#skips = this.#recent(this.#skips, SKIPS.withinMs);
    if (isCrowdPleaser(song)) return this.#say("lovedSkip", song.loves);
    return this.#skips.length >= SKIPS.count ? this.#say("skips") : null;
  }

  movedOwnSongUp(): string | null {
    return this.#say("queueJump");
  }

  paused(): string | null {
    this.#pauses = this.#recent(this.#pauses, PAUSES.withinMs);
    return this.#pauses.length >= PAUSES.count ? this.#say("pauses") : null;
  }

  clear(): void {
    this.#skips = [];
    this.#pauses = [];
    this.#lastLineAt = null;
  }

  /** The times still within the window, and now. */
  #recent(times: number[], withinMs: number): number[] {
    const now = this.#now();
    return [...times.filter((time) => now - time < withinMs), now];
  }

  #say(occasion: Occasion, loves = 0): string | null {
    const now = this.#now();
    if (this.#lastLineAt !== null && now - this.#lastLineAt < COOLDOWN_MS) return null;
    this.#lastLineAt = now;
    if (occasion === "skips") this.#skips = [];
    if (occasion === "pauses") this.#pauses = [];
    const fresh = LINES[occasion].filter((line) => line !== this.#lastLines.get(occasion));
    const line = fresh[Math.floor(Math.random() * fresh.length)]!;
    this.#lastLines.set(occasion, line);
    return line.replace("{loves}", String(loves));
  }
}
