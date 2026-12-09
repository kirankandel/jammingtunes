// Co-hosts: guests the host trusts with the deck's controls from their own phone. The host ranks
// them by appointing them in order. Two can always be active; a bigger crowd opens more slots
// (one per five guests online), and only the top-ranked co-hosts that fit are active. When the
// crowd shrinks, the lowest-ranked extras pause and get their powers back when people return.

export const BASE_COHOST_SLOTS = 2;
export const GUESTS_PER_EXTRA_SLOT = 5;

export type AppointResult = { ok: true } | { ok: false; reason: "already" | "full" };

/** How many co-hosts may be active with this many guests online. */
export function cohostSlots(onlineGuests: number): number {
  return Math.max(BASE_COHOST_SLOTS, Math.floor(onlineGuests / GUESTS_PER_EXTRA_SLOT));
}

export class CoHosts {
  #ranked: string[] = [];

  /** Appoints at the bottom of the ranking, if a slot is free right now. */
  appoint(seatId: string, onlineGuests: number): AppointResult {
    if (this.#ranked.includes(seatId)) return { ok: false, reason: "already" };
    if (this.#ranked.length >= cohostSlots(onlineGuests)) return { ok: false, reason: "full" };
    this.#ranked = [...this.#ranked, seatId];
    return { ok: true };
  }

  remove(seatId: string): boolean {
    const kept = this.#ranked.filter((id) => id !== seatId);
    if (kept.length === this.#ranked.length) return false;
    this.#ranked = kept;
    return true;
  }

  isActive(seatId: string, onlineGuests: number): boolean {
    const rank = this.#ranked.indexOf(seatId);
    return rank !== -1 && rank < cohostSlots(onlineGuests);
  }

  /** Every co-host in rank order, with whether they hold powers right now. */
  view(onlineGuests: number): { seatId: string; rank: number; active: boolean }[] {
    const slots = cohostSlots(onlineGuests);
    return this.#ranked.map((seatId, index) => ({ seatId, rank: index + 1, active: index < slots }));
  }

  clear(): void {
    this.#ranked = [];
  }

  toSnapshot(): string[] {
    return [...this.#ranked];
  }

  restore(seatIds: string[] | undefined): void {
    this.#ranked = [...new Set(seatIds ?? [])];
  }
}
