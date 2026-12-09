// Reactions to the playing song. A new or changed one floats across the deck; the tally of who
// reacted how is kept per song for the session. A held-down button is rate limited too.

export const REACTIONS = ["love", "dislike", "angry", "laugh"] as const;
export type Reaction = (typeof REACTIONS)[number];

export const REACTION_INTERVAL_MS = 1000;

export function isReaction(value: unknown): value is Reaction {
  return typeof value === "string" && (REACTIONS as readonly string[]).includes(value);
}

export class ReactionLimiter {
  #lastAt = new Map<string, number>();
  #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  allow(who: string): boolean {
    const now = this.#now();
    const last = this.#lastAt.get(who);
    if (last !== undefined && now - last < REACTION_INTERVAL_MS) return false;
    this.#lastAt.set(who, now);
    // Entries older than the interval can never block again; drop them so the map stays small.
    if (this.#lastAt.size > 500) {
      for (const [key, at] of this.#lastAt) if (now - at >= REACTION_INTERVAL_MS) this.#lastAt.delete(key);
    }
    return true;
  }
}

/** Who reacted how to one song: seat IDs per reaction. */
export type ReactionTallyView = Record<Reaction, string[]>;

// One reaction per person per song, keyed by video so it carries over when the song is played
// again later. Choosing another reaction replaces the old one.
export class ReactionTally {
  readonly #byVideo = new Map<string, Map<string, Reaction>>();

  /** Returns false when the person had already given this exact reaction. */
  set(videoId: string, reaction: Reaction, seatId: string): boolean {
    const people = this.#byVideo.get(videoId) ?? new Map<string, Reaction>();
    if (people.get(seatId) === reaction) return false;
    people.set(seatId, reaction);
    this.#byVideo.set(videoId, people);
    return true;
  }

  view(videoId: string | null): ReactionTallyView {
    const view = {} as ReactionTallyView;
    for (const reaction of REACTIONS) view[reaction] = [];
    const people = videoId === null ? undefined : this.#byVideo.get(videoId);
    for (const [seatId, reaction] of people ?? []) view[reaction].push(seatId);
    return view;
  }
}
