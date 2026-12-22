// Devices that have joined before, so a returning guest skips the code and the host's approval,
// even in a later session. The browser holds a random key in an HttpOnly cookie; only its hash is
// kept here, with the name and seat it rejoins as. Removing someone forgets their device, so a
// kicked guest can't reload their way back in.
import { randomBytes } from "node:crypto";
import { hashToken } from "./sessions";

export const REMEMBER_FOR_MS = 30 * 24 * 60 * 60 * 1000;

export interface RememberedDevice {
  keyHash: string;
  seatId: string;
  name: string;
  // The seat token this device was last given; missing in devices saved before it was kept.
  tokenHash?: string;
  lastUsedAt: number;
}

export class RememberedDevices {
  #byKeyHash = new Map<string, RememberedDevice>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /**
   * Remembers this device as this person. Pass the key the browser already has to keep using it;
   * a new key is made otherwise. Returns the key to set in the cookie.
   */
  remember(seatId: string, name: string, existingKey?: string, tokenHash?: string): string {
    const key = existingKey && this.#byKeyHash.has(hashToken(existingKey)) ? existingKey : randomBytes(24).toString("base64url");
    this.#byKeyHash.set(hashToken(key), { keyHash: hashToken(key), seatId, name, tokenHash, lastUsedAt: this.#now() });
    return key;
  }

  /** Who this device rejoins as, or null if it isn't remembered or hasn't been seen for too long. */
  find(key: string | undefined): RememberedDevice | null {
    if (!key) return null;
    const device = this.#byKeyHash.get(hashToken(key));
    if (!device) return null;
    if (this.#now() - device.lastUsedAt > REMEMBER_FOR_MS) {
      this.#byKeyHash.delete(device.keyHash);
      return null;
    }
    return device;
  }

  /** Forgets every device that rejoins as this seat; true if any was forgotten. */
  forgetSeat(seatId: string): boolean {
    let forgot = false;
    for (const [keyHash, device] of this.#byKeyHash) {
      if (device.seatId !== seatId) continue;
      this.#byKeyHash.delete(keyHash);
      forgot = true;
    }
    return forgot;
  }

  /** The host renamed someone: their devices come back under the new name. */
  rename(seatId: string, name: string): void {
    for (const device of this.#byKeyHash.values()) {
      if (device.seatId === seatId) device.name = name;
    }
  }

  toSnapshot(): RememberedDevice[] {
    const cutoff = this.#now() - REMEMBER_FOR_MS;
    return [...this.#byKeyHash.values()].filter((device) => device.lastUsedAt >= cutoff);
  }

  restore(devices: RememberedDevice[] = []): void {
    this.#byKeyHash = new Map(devices.map((device) => [device.keyHash, { ...device }]));
  }
}
