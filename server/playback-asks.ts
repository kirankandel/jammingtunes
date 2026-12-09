// Guests can't touch the deck, but they can ask the host to pause, resume, or change the volume.
// Each kind of ask is one entry that collects names, so ten taps make one tidy request, and each
// clears itself once the host acts on it or after a couple of minutes.

export const ASK_KINDS = ["pause", "resume", "louder", "quieter"] as const;
export type AskKind = (typeof ASK_KINDS)[number];

export const ASK_LIFETIME_MS = 2 * 60_000;
export const ASK_COOLDOWN_MS = 30_000;

export interface PlaybackAsk {
  kind: AskKind;
  names: string[];
  seatIds: string[];
  at: number;
}

export type AskResult = { ok: true } | { ok: false; reason: "too-soon"; retryAt: number };

export function isAskKind(value: unknown): value is AskKind {
  return typeof value === "string" && (ASK_KINDS as readonly string[]).includes(value);
}

export class PlaybackAsks {
  readonly #asks = new Map<AskKind, PlaybackAsk>();
  readonly #lastAskAt = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  ask(kind: AskKind, person: { seatId: string; name: string }): AskResult {
    const now = this.#now();
    const last = this.#lastAskAt.get(person.seatId);
    if (last !== undefined && now - last < ASK_COOLDOWN_MS) return { ok: false, reason: "too-soon", retryAt: last + ASK_COOLDOWN_MS };
    this.#lastAskAt.set(person.seatId, now);
    const existing = this.#asks.get(kind);
    if (!existing) {
      this.#asks.set(kind, { kind, names: [person.name], seatIds: [person.seatId], at: now });
    } else if (!existing.seatIds.includes(person.seatId)) {
      this.#asks.set(kind, { ...existing, names: [...existing.names, person.name], seatIds: [...existing.seatIds, person.seatId], at: now });
    } else {
      this.#asks.set(kind, { ...existing, at: now });
    }
    return { ok: true };
  }

  /** Clears the given kinds, e.g. once the host acted on them; true when any were pending. */
  resolve(...kinds: AskKind[]): boolean {
    let changed = false;
    for (const kind of kinds) changed = this.#asks.delete(kind) || changed;
    return changed;
  }

  /** Drops asks nobody has repeated for a while; true when any went. */
  prune(): boolean {
    const cutoff = this.#now() - ASK_LIFETIME_MS;
    return this.resolve(...[...this.#asks.values()].filter((ask) => ask.at <= cutoff).map((ask) => ask.kind));
  }

  clear(): void {
    this.#asks.clear();
    this.#lastAskAt.clear();
  }

  list(): PlaybackAsk[] {
    return ASK_KINDS.flatMap((kind) => this.#asks.get(kind) ?? []);
  }
}
