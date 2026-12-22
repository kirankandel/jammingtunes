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

export type JoinFailure = "bad-code" | "invalid-name" | "name-taken" | "too-many-attempts" | "banned" | "invite-only";

// What the shared code does for a device without a seat. Personal invites always join directly,
// and a device that already has a seat may always take it back.
export type SharedCodePolicy = "open" | "approval" | "closed";

// A ban blocks both the device (IP) and the person (seat, which personal invites reuse), so a
// banned guest can neither rejoin with the shared code nor with their invite from another device.
export interface BanRecord {
  id: string;
  name: string;
  ip: string;
  seatId: string;
  bannedAt: number;
  // null: banned for the rest of the session. Otherwise a suspension that lifts itself then.
  until: number | null;
}

export interface PersonView {
  seatId: string;
  name: string;
  ip: string;
  joinedAt: number;
  via: "code" | "invite";
  // Used to match live sockets; never sent to the deck.
  tokenHash: string;
}

export type RenameResult =
  | { ok: true; session: Session }
  | { ok: false; reason: "not-found" | "invalid-name" | "name-taken" };

export type JoinResult =
  | { ok: true; session: Session; token: string; replaced: Session[] }
  | { ok: false; reason: JoinFailure }
  // The code and name are fine; the host has to let them in (see `admit`).
  | { ok: false; reason: "needs-approval"; name: string };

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
  // Optional: saves from before bans existed have none.
  bans?: BanRecord[];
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
  readonly #bans = new Map<string, BanRecord>();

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
    this.#bans.clear();
  }

  toSnapshot(): SessionSnapshot {
    return {
      accessCode: this.#accessCode,
      sessions: [...this.#byIp.values()],
      invites: [...this.#invites.values()],
      bans: [...this.#bans.values()],
    };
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
    for (const ban of snapshot.bans ?? []) this.#bans.set(ban.id, { ...ban, until: ban.until ?? null });
    this.#dropExpired();
  }

  /** Whether the seat this token was given for is still held with it. */
  isSeated(tokenHash: string): boolean {
    const session = this.#byTokenHash.get(tokenHash);
    return session !== undefined && !this.#isExpired(session);
  }

  // Marks the seat as active, extending its lifetime. Returns false if it had already expired.
  touch(session: Session): boolean {
    if (this.#isExpired(session)) return false;
    session.lastSeenAt = this.#now();
    return true;
  }

  join(code: string, requestedName: string, ip: string, sharedCode: SharedCodePolicy = "open"): JoinResult {
    if (this.#isLockedOut(ip)) return { ok: false, reason: "too-many-attempts" };
    this.#dropExpired();

    const invite = this.#invites.get(code);
    // Failures age out of the window but are never cleared by a success: anyone who knows the
    // shared code could otherwise reset their counter between guesses at personal codes.
    if (code !== this.#accessCode && !invite) {
      this.#recordFailure(ip);
      return { ok: false, reason: "bad-code" };
    }
    // Checked only after the code is known to be right, so a ban doesn't reveal valid codes.
    if (this.#isBanned(ip, invite?.seatId)) return { ok: false, reason: "banned" };

    if (!invite && sharedCode !== "open" && !this.#byIp.has(ip)) {
      if (sharedCode === "closed") return { ok: false, reason: "invite-only" };
      const name = normalizeName(requestedName);
      if (!isValidName(name)) return { ok: false, reason: "invalid-name" };
      if (this.#isNameTaken(name)) return { ok: false, reason: "name-taken" };
      return { ok: false, reason: "needs-approval", name };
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

  #joinWithInvite(invite: PersonalInvite, ip: string): JoinResult {
    return this.#seatPerson(invite.seatId, invite.name, ip);
  }

  // One seat per person: their seat moves to this device, and whatever this device was seated
  // as before steps aside, so both "one per IP" and "one per person" hold.
  #seatPerson(seatId: string, name: string, ip: string): JoinResult {
    const replaced = new Set<Session>();
    const samePerson = this.#findBySeatId(seatId);
    const sameDevice = this.#byIp.get(ip);
    if (samePerson) replaced.add(samePerson);
    if (sameDevice) replaced.add(sameDevice);
    for (const session of replaced) this.#remove(session);
    return { ok: true, ...this.#seat(seatId, name, ip), replaced: [...replaced] };
  }

  /**
   * Seats a device that joined before, as the same person, without a code. Bans still hold, the
   * name can't have been taken by someone else since, and an invite-only session lets back in
   * only people whose personal invite still exists.
   */
  rejoin(seatId: string, name: string, ip: string, sharedCode: SharedCodePolicy = "open"): JoinResult {
    this.#dropExpired();
    if (this.#isBanned(ip, seatId)) return { ok: false, reason: "banned" };
    const invited = [...this.#invites.values()].some((invite) => invite.seatId === seatId);
    if (sharedCode === "closed" && !invited) return { ok: false, reason: "invite-only" };
    if (this.#isNameTaken(name, seatId)) return { ok: false, reason: "name-taken" };
    return this.#seatPerson(seatId, name, ip);
  }

  // Seats someone the host approved. Checks run again: things may have changed while they waited.
  admit(requestedName: string, ip: string): JoinResult {
    this.#dropExpired();
    if (this.#isBanned(ip, undefined)) return { ok: false, reason: "banned" };
    return this.#joinWithSessionCode(requestedName, ip);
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

  listPeople(): PersonView[] {
    this.#dropExpired();
    const inviteSeats = new Set([...this.#invites.values()].map((invite) => invite.seatId));
    return [...this.#byIp.values()]
      .map((session) => ({
        seatId: session.seatId,
        name: session.name,
        ip: session.ip,
        joinedAt: session.joinedAt,
        via: inviteSeats.has(session.seatId) ? ("invite" as const) : ("code" as const),
        tokenHash: session.tokenHash,
      }))
      .sort((a, b) => a.joinedAt - b.joinedAt);
  }

  // Renames the person everywhere the store knows them, including their personal invite,
  // so rejoining with the invite keeps the new name.
  rename(seatId: string, requestedName: string): RenameResult {
    const session = this.#findBySeatId(seatId);
    if (!session) return { ok: false, reason: "not-found" };
    const name = normalizeName(requestedName);
    if (!isValidName(name)) return { ok: false, reason: "invalid-name" };
    if (this.#isNameTaken(name, seatId)) return { ok: false, reason: "name-taken" };

    session.name = name;
    for (const invite of this.#invites.values()) {
      if (invite.seatId === seatId) invite.name = name;
    }
    return { ok: true, session };
  }

  // Removes the seat; the person may join again (with the code, or their invite).
  kick(seatId: string): Session | null {
    const session = this.#findBySeatId(seatId);
    if (session) this.#remove(session);
    return session;
  }

  // Without a duration it's a ban for the rest of the session; with one, a suspension.
  ban(seatId: string, durationMs: number | null = null): { ban: BanRecord; removed: Session } | null {
    const session = this.#findBySeatId(seatId);
    if (!session) return null;
    const now = this.#now();
    const until = durationMs === null ? null : now + durationMs;
    const ban: BanRecord = { id: randomUUID(), name: session.name, ip: session.ip, seatId, bannedAt: now, until };
    this.#bans.set(ban.id, ban);
    this.#remove(session);
    return { ban, removed: session };
  }

  unban(banId: string): boolean {
    return this.#bans.delete(banId);
  }

  listBans(): BanRecord[] {
    this.#dropLiftedBans();
    return [...this.#bans.values()].sort((a, b) => a.bannedAt - b.bannedAt);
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
  /** The invite's seat comes back even when nobody is sitting in it, so it can be forgotten too. */
  revokeInvite(code: string): { revoked: false } | { revoked: true; seatId: string; unseated: Session | null } {
    const invite = this.#invites.get(code);
    if (!invite) return { revoked: false };
    this.#invites.delete(code);
    const seated = this.#findBySeatId(invite.seatId);
    if (seated) this.#remove(seated);
    return { revoked: true, seatId: invite.seatId, unseated: seated };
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

  #dropLiftedBans(): void {
    const now = this.#now();
    for (const [id, ban] of this.#bans) {
      if (ban.until !== null && ban.until <= now) this.#bans.delete(id);
    }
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
  // `exceptSeatId` lets a person keep (or re-case) their own name when renamed.
  #isNameTaken(name: string, exceptSeatId: string | null = null): boolean {
    const key = nameKey(name);
    for (const session of this.#byIp.values()) {
      if (session.seatId !== exceptSeatId && nameKey(session.name) === key) return true;
    }
    for (const invite of this.#invites.values()) {
      if (invite.seatId !== exceptSeatId && nameKey(invite.name) === key) return true;
    }
    return false;
  }

  #isBanned(ip: string, inviteSeatId: string | undefined): boolean {
    this.#dropLiftedBans();
    for (const ban of this.#bans.values()) {
      if (ban.ip === ip || (inviteSeatId !== undefined && ban.seatId === inviteSeatId)) return true;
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
