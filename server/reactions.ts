// Reactions to the playing song. Each one floats across the deck; the tally of who reacted how
// lives only as long as the song. Each person is limited so a held-down button can't flood it.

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

/** Who reacted how to one song: each person counts once per reaction, however often they tap. */
export type ReactionTallyView = Record<Reaction, string[]>;

export class ReactionTally {
  #trackId: string | null = null;
  #byReaction = new Map<Reaction, Set<string>>();

  add(trackId: string, reaction: Reaction, seatId: string): void {
    if (trackId !== this.#trackId) {
      this.#trackId = trackId;
      this.#byReaction = new Map();
    }
    const people = this.#byReaction.get(reaction) ?? new Set<string>();
    people.add(seatId);
    this.#byReaction.set(reaction, people);
  }

  view(currentTrackId: string | null): ReactionTallyView {
    const current = currentTrackId !== null && currentTrackId === this.#trackId;
    const view = {} as ReactionTallyView;
    for (const reaction of REACTIONS) view[reaction] = current ? [...(this.#byReaction.get(reaction) ?? [])] : [];
    return view;
  }
}
