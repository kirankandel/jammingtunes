// People the host made hosts: from their own device they can do everything the host can.
// It's tied to the browser as well as the seat. A seat can move to another device, by its address or
// a personal invite's code, and whoever takes it that way must not become a host with it.

export interface HostRecord {
  seatId: string;
  tokenHash: string;
}

export class Hosts {
  // Seat to the hash of the seat token its browser holds.
  readonly #tokenHashes = new Map<string, string>();

  add({ seatId, tokenHash }: HostRecord): void {
    this.#tokenHashes.set(seatId, tokenHash);
  }

  /** Whether this is the browser that was made a host, not just someone in the same seat. */
  includes({ seatId, tokenHash }: HostRecord): boolean {
    return this.#tokenHashes.get(seatId) === tokenHash;
  }

  has(seatId: string): boolean {
    return this.#tokenHashes.has(seatId);
  }

  remove(seatId: string): boolean {
    return this.#tokenHashes.delete(seatId);
  }

  seats(): string[] {
    return [...this.#tokenHashes.keys()];
  }

  toSnapshot(): HostRecord[] {
    return [...this.#tokenHashes].map(([seatId, tokenHash]) => ({ seatId, tokenHash }));
  }

  restore(snapshot: readonly HostRecord[] = []): void {
    this.#tokenHashes.clear();
    for (const host of snapshot) this.add(host);
  }
}
