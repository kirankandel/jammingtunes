// Each person, the host included, may add a few songs per half hour, so nobody fills the queue in
// one go. Taking a song back out before it plays gives the slot back.

export const MAX_ADDS_PER_WINDOW = 3;
export const ADD_WINDOW_MS = 30 * 60_000;

export type AllowanceCheck = { ok: true; remaining: number } | { ok: false; retryAt: number };

interface AddRecord {
  key: string;
  at: number;
}

export class AddAllowance {
  readonly #adds = new Map<string, AddRecord[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Reserves a slot under `key` if the person has one left. */
  reserve(seatId: string, key: string): AllowanceCheck {
    const recent = this.#recent(seatId);
    if (recent.length >= MAX_ADDS_PER_WINDOW) return { ok: false, retryAt: recent[0]!.at + ADD_WINDOW_MS };
    recent.push({ key, at: this.#now() });
    this.#adds.set(seatId, recent);
    return { ok: true, remaining: MAX_ADDS_PER_WINDOW - recent.length };
  }

  /** Renames a reservation once the song exists, so removing that song can find it. */
  rename(oldKey: string, newKey: string): void {
    for (const records of this.#adds.values()) {
      const record = records.find((entry) => entry.key === oldKey);
      if (record) record.key = newKey;
    }
  }

  /** Gives the slot back: the add failed, or the song was removed before it played. */
  release(key: string): void {
    for (const [seatId, records] of this.#adds) {
      const kept = records.filter((entry) => entry.key !== key);
      if (kept.length !== records.length) this.#adds.set(seatId, kept);
    }
  }

  #recent(seatId: string): AddRecord[] {
    const cutoff = this.#now() - ADD_WINDOW_MS;
    return (this.#adds.get(seatId) ?? []).filter((entry) => entry.at > cutoff);
  }
}
