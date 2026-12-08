import { randomBytes } from "node:crypto";

// People asking to join with the shared code, waiting for the host to let them in.
// Kept in memory only: after a restart, guests simply ask again.

export const REQUEST_LIFETIME_MS = 5 * 60_000;
export const MAX_REQUESTS_PER_DEVICE = 3;
export const REQUEST_WINDOW_MS = 10 * 60_000;
const MAX_WAITING = 50;

export interface JoinRequest {
  // Secret: whoever holds it collects the seat once approved, so it only ever goes to the
  // requesting device and the host's deck, and it is only honoured from the requesting IP.
  id: string;
  name: string;
  ip: string;
  createdAt: number;
}

export type RequestOutcome =
  | { status: "waiting" }
  | { status: "approved"; token: string; name: string }
  | { status: "declined" }
  | { status: "failed"; message: string };

export type CreateRequestResult =
  | { ok: true; request: JoinRequest }
  | { ok: false; reason: "too-many-requests" | "too-many-waiting" };

export class JoinRequests {
  readonly #now: () => number;
  readonly #waiting = new Map<string, JoinRequest>();
  // Decided requests, kept briefly so the guest's next poll can collect the answer.
  readonly #outcomes = new Map<string, { outcome: RequestOutcome; ip: string; at: number }>();
  readonly #recentByIp = new Map<string, number[]>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  // A device has at most one waiting request: asking again replaces it.
  create(name: string, ip: string): CreateRequestResult {
    this.#dropStale();
    const now = this.#now();
    const recent = (this.#recentByIp.get(ip) ?? []).filter((at) => now - at < REQUEST_WINDOW_MS);
    if (recent.length >= MAX_REQUESTS_PER_DEVICE) return { ok: false, reason: "too-many-requests" };

    for (const [id, request] of this.#waiting) {
      if (request.ip === ip) this.#waiting.delete(id);
    }
    if (this.#waiting.size >= MAX_WAITING) return { ok: false, reason: "too-many-waiting" };

    recent.push(now);
    this.#recentByIp.set(ip, recent);
    const request: JoinRequest = { id: randomBytes(24).toString("base64url"), name, ip, createdAt: now };
    this.#waiting.set(request.id, request);
    return { ok: true, request };
  }

  list(): JoinRequest[] {
    this.#dropStale();
    return [...this.#waiting.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  // Removes the request from the waiting list; the caller decides what the answer is.
  take(id: string): JoinRequest | null {
    this.#dropStale();
    const request = this.#waiting.get(id) ?? null;
    if (request) this.#waiting.delete(id);
    return request;
  }

  answer(request: JoinRequest, outcome: RequestOutcome): void {
    this.#outcomes.set(request.id, { outcome, ip: request.ip, at: this.#now() });
  }

  // The guest's poll. An answer is handed over once; unknown, expired or foreign ids look the same.
  check(id: string, ip: string): RequestOutcome | null {
    this.#dropStale();
    const waiting = this.#waiting.get(id);
    if (waiting) return waiting.ip === ip ? { status: "waiting" } : null;
    const decided = this.#outcomes.get(id);
    if (!decided || decided.ip !== ip) return null;
    this.#outcomes.delete(id);
    return decided.outcome;
  }

  cancel(id: string, ip: string): boolean {
    const request = this.#waiting.get(id);
    if (!request || request.ip !== ip) return false;
    this.#waiting.delete(id);
    return true;
  }

  clear(): void {
    this.#waiting.clear();
    this.#outcomes.clear();
  }

  #dropStale(): void {
    const now = this.#now();
    for (const [id, request] of this.#waiting) {
      if (now - request.createdAt >= REQUEST_LIFETIME_MS) this.#waiting.delete(id);
    }
    for (const [id, decided] of this.#outcomes) {
      if (now - decided.at >= REQUEST_LIFETIME_MS) this.#outcomes.delete(id);
    }
  }
}
