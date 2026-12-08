// Reactions to the playing song. They only float across the deck for a moment, so nothing is
// stored; each person is limited so a held-down button can't flood the screen.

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
