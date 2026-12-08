import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";

export interface Session {
  // Stable for the person across take-overs, unlike the token, so "your songs" follow you.
  seatId: string;
  // Only the hash of the cookie token is kept (in memory and on disk), so a copied save file
  // can't be used to take over anyone's seat.
  tokenHash: string;
  name: string;
  ip: string;
  joinedAt: number;
  // Refreshed whenever the guest checks in or reconnects; seats idle past SEAT_LIFETIME_MS are dropped.
  lastSeenAt: number;
}

// A personal invite created by the host. The code *is* the identity: whoever joins with it
// joins as `name`, and the seat is pre-assigned so it survives moving between devices.
export interface PersonalInvite {
  code: string;
  name: string;
  seatId: string;
  createdAt: number;
}

export interface InviteStatus extends PersonalInvite {
  joined: boolean;
}

export type JoinFailure = "bad-code" | "invalid-name" | "name-taken" | "too-many-attempts";

export type JoinResult =
  | { ok: true; session: Session; token: string; replaced: Session[] }
  | { ok: false; reason: JoinFailure };

export type CreateInviteResult =
  | { ok: true; invite: PersonalInvite }
  | { ok: false; reason: "invalid-name" | "name-taken" };

export const NAME_MAX_LENGTH = 24;
// How long a seat survives without being seen. The seat cookie uses the same lifetime, so a seat
// never outlives its cookie. Without this, a saved seat would stay bound to its IP indefinitely,
// and whichever device the router later hands that IP to would inherit the name and songs.
export const SEAT_LIFETIME_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 60_000;
const VALID_NAME = /^[\p{L}\p{N}][\p{L}\p{N} '._-]*$/u;

export function createAccessCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function normalizeName(raw: string): string {
  return raw.normalize("NFKC").trim().replace(/\s+/g, " ");
}

function nameKey(name: string): string {
  return name.toLocaleLowerCase();
}

export interface SessionSnapshot {
  accessCode: string;
  sessions: Session[];
  invites: PersonalInvite[];
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class SessionStore {
  #accessCode: string;
  readonly #now: () => number;
  readonly #byTokenHash = new Map<string, Session>();
  readonly #byIp = new Map<string, Session>();
  readonly #invites = new Map<string, PersonalInvite>();
  readonly #failedAttempts = new Map<string, number[]>();

  constructor(accessCode: string, now: () => number = Date.now) {
    this.#accessCode = accessCode;
    this.#now = now;
  }

  get accessCode(): string {
    return this.#accessCode;
  }

  // "New session": everyone and every invite is forgotten and the code changes.
  // Wrong-guess counters are kept, so a reset can't be used to dodge a lockout.
  reset(accessCode: string): void {
    this.#accessCode = accessCode;
    this.#byTokenHash.clear();
    this.#byIp.clear();
    this.#invites.clear();
  }

  toSnapshot(): SessionSnapshot {
    return { accessCode: this.#accessCode, sessions: [...this.#byIp.values()], invites: [...this.#invites.values()] };
  }

  restore(snapshot: SessionSnapshot): void {
    this.reset(snapshot.accessCode);
    for (const saved of snapshot.sessions) {
      // Saves from before lastSeenAt existed fall back to the join time.
      const session = { ...saved, lastSeenAt: saved.lastSeenAt ?? saved.joinedAt };
      this.#byTokenHash.set(session.tokenHash, session);
      this.#byIp.set(session.ip, session);
    }
    for (const invite of snapshot.invites) this.#invites.set(invite.code, invite);
    this.#dropExpired();
  }

  // Marks the seat as active, extending its lifetime. Returns false if it had already expired.
  touch(session: Session): boolean {
    if (this.#isExpired(session)) return false;
    session.lastSeenAt = this.#now();
    return true;
  }

  join(code: string, requestedName: string, ip: string): JoinResult {
    if (this.#isLockedOut(ip)) return { ok: false, reason: "too-many-attempts" };
    this.#dropExpired();

    const invite = this.#invites.get(code);
    // Failures age out of the window but are never cleared by a success: anyone who knows the
    // shared code could otherwise reset their counter between guesses at personal codes.
    if (code !== this.#accessCode && !invite) {
      this.#recordFailure(ip);
      return { ok: false, reason: "bad-code" };
    }

    return invite ? this.#joinWithInvite(invite, ip) : this.#joinWithSessionCode(requestedName, ip);
  }

  // One seat per IP: a new join from an IP that already has a seat takes it over,
  // keeping the original name so a device can't shed its identity by re-joining.
  #joinWithSessionCode(requestedName: string, ip: string): JoinResult {
    const previous = this.#byIp.get(ip) ?? null;
    if (previous) {
      this.#remove(previous);
      return { ok: true, ...this.#seat(previous.seatId, previous.name, ip), replaced: [previous] };
    }

    const name = normalizeName(requestedName);
    if (!isValidName(name)) return { ok: false, reason: "invalid-name" };
    if (this.#isNameTaken(name)) return { ok: false, reason: "name-taken" };
    return { ok: true, ...this.#seat(randomUUID(), name, ip), replaced: [] };
  }

  // One seat per person: the invite's seat moves to this device, and whatever this device
  // was seated as before steps aside, so both "one per IP" and "one per person" hold.
  #joinWithInvite(invite: PersonalInvite, ip: string): JoinResult {
    const replaced = new Set<Session>();
    const samePerson = this.#findBySeatId(invite.seatId);
    const sameDevice = this.#byIp.get(ip);
    if (samePerson) replaced.add(samePerson);
    if (sameDevice) replaced.add(sameDevice);
    for (const session of replaced) this.#remove(session);

    return { ok: true, ...this.#seat(invite.seatId, invite.name, ip), replaced: [...replaced] };
  }

  findByToken(token: string | undefined): Session | null {
    if (!token) return null;
    const session = this.#byTokenHash.get(hashToken(token));
    if (!session) return null;
    if (this.#isExpired(session)) {
      this.#remove(session);
      return null;
    }
    return session;
  }

  createInvite(requestedName: string): CreateInviteResult {
    this.#dropExpired();
    const name = normalizeName(requestedName);
    if (!isValidName(name)) return { ok: false, reason: "invalid-name" };
    if (this.#isNameTaken(name)) return { ok: false, reason: "name-taken" };

    const invite: PersonalInvite = { code: this.#unusedCode(), name, seatId: randomUUID(), createdAt: this.#now() };
    this.#invites.set(invite.code, invite);
    return { ok: true, invite };
  }

  // Revoking also unseats the person, so a leaked QR stops working everywhere at once.
  revokeInvite(code: string): { revoked: boolean; unseated: Session | null } {
    const invite = this.#invites.get(code);
    if (!invite) return { revoked: false, unseated: null };
    this.#invites.delete(code);
    const seated = this.#findBySeatId(invite.seatId);
    if (seated) this.#remove(seated);
    return { revoked: true, unseated: seated };
  }

  listInvites(): InviteStatus[] {
    this.#dropExpired();
    return [...this.#invites.values()]
      .map((invite) => ({ ...invite, joined: this.#findBySeatId(invite.seatId) !== null }))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  #seat(seatId: string, name: string, ip: string): { session: Session; token: string } {
    const token = randomBytes(24).toString("base64url");
    const now = this.#now();
    const session: Session = { seatId, tokenHash: hashToken(token), name, ip, joinedAt: now, lastSeenAt: now };
    this.#byTokenHash.set(session.tokenHash, session);
    this.#byIp.set(ip, session);
    return { session, token };
  }

  #remove(session: Session): void {
    this.#byTokenHash.delete(session.tokenHash);
    if (this.#byIp.get(session.ip) === session) this.#byIp.delete(session.ip);
  }

  #isExpired(session: Session): boolean {
    return this.#now() - session.lastSeenAt > SEAT_LIFETIME_MS;
  }

  #dropExpired(): void {
    for (const session of [...this.#byIp.values()]) {
      if (this.#isExpired(session)) this.#remove(session);
    }
  }

  #findBySeatId(seatId: string): Session | null {
    for (const session of this.#byIp.values()) {
      if (session.seatId === seatId) return session;
    }
    return null;
  }

  // Invite names are reserved even before the person joins, so nobody can claim them first.
  #isNameTaken(name: string): boolean {
    const key = nameKey(name);
    for (const session of this.#byIp.values()) {
      if (nameKey(session.name) === key) return true;
    }
    for (const invite of this.#invites.values()) {
      if (nameKey(invite.name) === key) return true;
    }
    return false;
  }

  #unusedCode(): string {
    let code: string;
    do code = createAccessCode();
    while (code === this.#accessCode || this.#invites.has(code));
    return code;
  }

  #recentFailures(ip: string): number[] {
    const cutoff = this.#now() - ATTEMPT_WINDOW_MS;
    const recent = (this.#failedAttempts.get(ip) ?? []).filter((time) => time > cutoff);
    this.#failedAttempts.set(ip, recent);
    return recent;
  }

  #isLockedOut(ip: string): boolean {
    return this.#recentFailures(ip).length >= MAX_FAILED_ATTEMPTS;
  }

  #recordFailure(ip: string): void {
    this.#recentFailures(ip).push(this.#now());
  }
}

function isValidName(name: string): boolean {
  return name.length > 0 && name.length <= NAME_MAX_LENGTH && VALID_NAME.test(name);
}
