import { describe, expect, test } from "bun:test";
import { createAccessCode, SEAT_LIFETIME_MS, SessionStore } from "./sessions";

const CODE = "482913";

function storeAt(startTime = 0) {
  let time = startTime;
  const store = new SessionStore(CODE, () => time);
  return { store, advance: (ms: number) => (time += ms) };
}

describe("createAccessCode", () => {
  test("is always six digits", () => {
    for (let i = 0; i < 200; i++) expect(createAccessCode()).toMatch(/^\d{6}$/);
  });
});

describe("SessionStore.join", () => {
  test("seats a guest with the right code", () => {
    const { store } = storeAt();
    const result = store.join(CODE, "  Kiran  ", "10.0.0.2");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.session.name).toBe("Kiran");
    expect(result.replaced).toEqual([]);
    expect(store.findByToken(result.token)).toEqual(result.session);
  });

  test("rejects a wrong code", () => {
    const { store } = storeAt();
    expect(store.join("000000", "Kiran", "10.0.0.2")).toEqual({ ok: false, reason: "bad-code" });
  });

  test("rejects names that are empty, too long or start with punctuation", () => {
    const { store } = storeAt();
    for (const name of ["   ", "x".repeat(25), "-dash", "<script>"]) {
      expect(store.join(CODE, name, "10.0.0.2")).toEqual({ ok: false, reason: "invalid-name" });
    }
  });

  test("treats names as taken regardless of case and spacing", () => {
    const { store } = storeAt();
    store.join(CODE, "Sita Rai", "10.0.0.2");
    expect(store.join(CODE, "sita   RAI", "10.0.0.3")).toEqual({ ok: false, reason: "name-taken" });
  });

  test("a second join from the same IP takes over the seat and keeps the name", () => {
    const { store } = storeAt();
    const first = store.join(CODE, "Kiran", "10.0.0.2");
    const second = store.join(CODE, "Someone Else", "10.0.0.2");
    if (!first.ok || !second.ok) throw new Error("expected both joins to succeed");

    expect(second.session.name).toBe("Kiran");
    expect(second.session.seatId).toBe(first.session.seatId);
    expect(second.replaced.map((s) => s.tokenHash)).toEqual([first.session.tokenHash]);
    expect(store.findByToken(first.token)).toBeNull();
    expect(store.findByToken(second.token)).not.toBeNull();
  });

  test("locks an IP out after five wrong codes, then lets it retry after a minute", () => {
    const { store, advance } = storeAt();
    for (let i = 0; i < 5; i++) store.join("111111", "Kiran", "10.0.0.9");
    expect(store.join(CODE, "Kiran", "10.0.0.9")).toEqual({ ok: false, reason: "too-many-attempts" });

    advance(60_001);
    expect(store.join(CODE, "Kiran", "10.0.0.9").ok).toBe(true);
  });

  test("a lockout on one IP does not affect others", () => {
    const { store } = storeAt();
    for (let i = 0; i < 5; i++) store.join("111111", "Kiran", "10.0.0.9");
    expect(store.join(CODE, "Sita", "10.0.0.10").ok).toBe(true);
  });
});

describe("SessionStore personal invites", () => {
  function joined(result: ReturnType<SessionStore["join"]>) {
    if (!result.ok) throw new Error(`expected join to succeed, got ${result.reason}`);
    return result;
  }

  test("creates a unique six-digit code that differs from the session code", () => {
    const { store } = storeAt();
    const codes = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const result = store.createInvite(`Guest ${i}`);
      if (!result.ok) throw new Error("expected invite");
      expect(result.invite.code).toMatch(/^\d{6}$/);
      expect(result.invite.code).not.toBe(CODE);
      codes.add(result.invite.code);
    }
    expect(codes.size).toBe(50);
  });

  test("joining with an invite uses the invite's name, whatever was typed", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    const result = joined(store.join(invite.invite.code, "Impostor", "10.0.0.2"));
    expect(result.session.name).toBe("Kiran");
    expect(result.session.seatId).toBe(invite.invite.seatId);
  });

  test("reserves the invite name before the person joins", () => {
    const { store } = storeAt();
    store.createInvite("Kiran");
    expect(store.join(CODE, "kiran", "10.0.0.3")).toEqual({ ok: false, reason: "name-taken" });
    expect(store.createInvite("KIRAN")).toEqual({ ok: false, reason: "name-taken" });
  });

  test("using the invite on another device moves the seat there", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    const phone = joined(store.join(invite.invite.code, "", "10.0.0.2"));
    const laptop = joined(store.join(invite.invite.code, "", "10.0.0.7"));

    expect(laptop.replaced.map((s) => s.tokenHash)).toEqual([phone.session.tokenHash]);
    expect(laptop.session.seatId).toBe(phone.session.seatId);
    expect(store.findByToken(phone.token)).toBeNull();
  });

  test("a device seated with the session code becomes the invited person", () => {
    const { store } = storeAt();
    const walkIn = joined(store.join(CODE, "Bob", "10.0.0.2"));
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");

    const result = joined(store.join(invite.invite.code, "", "10.0.0.2"));
    expect(result.session.name).toBe("Kiran");
    expect(result.replaced.map((s) => s.tokenHash)).toEqual([walkIn.session.tokenHash]);
  });

  test("lists invites with whether the person has joined", () => {
    const { store } = storeAt();
    const kiran = store.createInvite("Kiran");
    store.createInvite("Sita");
    if (!kiran.ok) throw new Error("expected invite");
    store.join(kiran.invite.code, "", "10.0.0.2");
    expect(store.listInvites().map((i) => [i.name, i.joined])).toEqual([
      ["Kiran", true],
      ["Sita", false],
    ]);
  });

  test("revoking unseats the person and the code stops working", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    const seated = joined(store.join(invite.invite.code, "", "10.0.0.2"));

    const result = store.revokeInvite(invite.invite.code);
    expect(result.revoked).toBe(true);
    if (!result.revoked) return;
    expect(result.seatId).toBe(seated.session.seatId);
    expect(result.unseated?.tokenHash).toBe(seated.session.tokenHash);
    expect(store.findByToken(seated.token)).toBeNull();
    expect(store.join(invite.invite.code, "", "10.0.0.2")).toEqual({ ok: false, reason: "bad-code" });
  });

  test("joining with the shared code does not reset the guess counter for personal codes", () => {
    const { store } = storeAt();
    store.createInvite("Kiran");
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 2; i++) store.join("000001", "", "10.0.0.9");
      store.join(CODE, "Mallory", "10.0.0.9");
    }
    expect(store.join("000002", "", "10.0.0.9")).toEqual({ ok: false, reason: "too-many-attempts" });
  });

  test("keeps only a hash of the token, which still finds the seat", () => {
    const { store } = storeAt();
    const result = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    expect(result.session.tokenHash).not.toContain(result.token);
    expect(JSON.stringify(store.toSnapshot())).not.toContain(result.token);
    expect(store.findByToken(result.token)?.name).toBe("Kiran");
  });

  test("a snapshot restores seats, invites and the code into a fresh store", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Sita");
    const kiran = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    if (!invite.ok) throw new Error("expected invite");

    const restored = new SessionStore("000000", () => 0);
    restored.restore(JSON.parse(JSON.stringify(store.toSnapshot())));

    expect(restored.accessCode).toBe(CODE);
    expect(restored.findByToken(kiran.token)?.name).toBe("Kiran");
    expect(restored.join(invite.invite.code, "", "10.0.0.5").ok).toBe(true);
    expect(restored.join(CODE, "sita", "10.0.0.6")).toEqual({ ok: false, reason: "name-taken" });
  });

  test("reset forgets everyone and changes the code", () => {
    const { store } = storeAt();
    const kiran = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    store.createInvite("Sita");
    store.reset("111111");

    expect(store.accessCode).toBe("111111");
    expect(store.findByToken(kiran.token)).toBeNull();
    expect(store.listInvites()).toEqual([]);
    expect(store.join(CODE, "Kiran", "10.0.0.2")).toEqual({ ok: false, reason: "bad-code" });
  });
});

describe("SessionStore seat expiry", () => {
  function joined(result: ReturnType<SessionStore["join"]>) {
    if (!result.ok) throw new Error(`expected join to succeed, got ${result.reason}`);
    return result;
  }

  test("a seat idle for longer than its lifetime is gone, and its token stops working", () => {
    const { store, advance } = storeAt();
    const kiran = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    advance(SEAT_LIFETIME_MS + 1);
    expect(store.findByToken(kiran.token)).toBeNull();
  });

  test("checking in keeps an active seat alive past the original lifetime", () => {
    const { store, advance } = storeAt();
    const kiran = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    advance(SEAT_LIFETIME_MS - 1000);
    expect(store.touch(kiran.session)).toBe(true);
    advance(SEAT_LIFETIME_MS - 1000);
    expect(store.findByToken(kiran.token)?.name).toBe("Kiran");
  });

  test("a device that later gets a stale seat's IP joins as a new person, not as the old one", () => {
    const { store, advance } = storeAt();
    const kiran = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    advance(SEAT_LIFETIME_MS + 1);

    const stranger = joined(store.join(CODE, "Mira", "10.0.0.2"));
    expect(stranger.session.name).toBe("Mira");
    expect(stranger.session.seatId).not.toBe(kiran.session.seatId);
    expect(stranger.replaced).toEqual([]);
  });

  test("a stale seat frees its name", () => {
    const { store, advance } = storeAt();
    store.join(CODE, "Kiran", "10.0.0.2");
    advance(SEAT_LIFETIME_MS + 1);
    expect(store.join(CODE, "Kiran", "10.0.0.3").ok).toBe(true);
  });

  test("restoring a saved session drops seats that went stale while it was saved", () => {
    const { store } = storeAt(0);
    store.join(CODE, "Kiran", "10.0.0.2");
    const saved = JSON.parse(JSON.stringify(store.toSnapshot()));

    const restored = new SessionStore("000000", () => SEAT_LIFETIME_MS + 1);
    restored.restore(saved);
    expect(restored.toSnapshot().sessions).toEqual([]);
    expect(restored.join(CODE, "Mira", "10.0.0.2")).toMatchObject({ ok: true, replaced: [] });
  });

  test("a stale seat can't be refreshed back to life", () => {
    const { store, advance } = storeAt();
    const kiran = joined(store.join(CODE, "Kiran", "10.0.0.2"));
    advance(SEAT_LIFETIME_MS + 1);
    expect(store.touch(kiran.session)).toBe(false);
  });

  test("personal invites outlive their seat: the person can come back with the code", () => {
    const { store, advance } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    joined(store.join(invite.invite.code, "", "10.0.0.2"));
    advance(SEAT_LIFETIME_MS + 1);

    const back = joined(store.join(invite.invite.code, "", "10.0.0.9"));
    expect(back.session.name).toBe("Kiran");
    expect(back.session.seatId).toBe(invite.invite.seatId);
  });
});

describe("SessionStore moderation", () => {
  function joined(result: ReturnType<SessionStore["join"]>) {
    if (!result.ok) throw new Error(`expected join to succeed, got ${result.reason}`);
    return result;
  }

  test("lists people with how they joined, in join order", () => {
    const { store, advance } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    store.join(CODE, "Sita", "10.0.0.2");
    advance(10);
    store.join(invite.invite.code, "", "10.0.0.3");
    expect(store.listPeople().map((p) => [p.name, p.ip, p.via])).toEqual([
      ["Sita", "10.0.0.2", "code"],
      ["Kiran", "10.0.0.3", "invite"],
    ]);
  });

  test("rename changes the seat and the person's invite, and keeps uniqueness", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    const kiran = joined(store.join(invite.invite.code, "", "10.0.0.2"));
    store.join(CODE, "Sita", "10.0.0.3");

    expect(store.rename(kiran.session.seatId, "sita")).toEqual({ ok: false, reason: "name-taken" });
    expect(store.rename(kiran.session.seatId, "<b>")).toEqual({ ok: false, reason: "invalid-name" });
    expect(store.rename("nobody", "Ravi")).toEqual({ ok: false, reason: "not-found" });

    expect(store.rename(kiran.session.seatId, "KIRAN").ok).toBe(true);
    expect(store.rename(kiran.session.seatId, "Kiran K").ok).toBe(true);
    expect(store.findByToken(kiran.token)?.name).toBe("Kiran K");
    expect(store.listInvites()[0]?.name).toBe("Kiran K");
  });

  test("kick removes the seat but the person may rejoin", () => {
    const { store } = storeAt();
    const sita = joined(store.join(CODE, "Sita", "10.0.0.2"));
    expect(store.kick(sita.session.seatId)?.name).toBe("Sita");
    expect(store.findByToken(sita.token)).toBeNull();
    expect(store.join(CODE, "Sita", "10.0.0.2").ok).toBe(true);
  });

  test("ban blocks the device from the shared code", () => {
    const { store } = storeAt();
    const sita = joined(store.join(CODE, "Sita", "10.0.0.2"));
    const result = store.ban(sita.session.seatId);
    expect(result?.ban.name).toBe("Sita");
    expect(store.findByToken(sita.token)).toBeNull();
    expect(store.join(CODE, "Someone", "10.0.0.2")).toEqual({ ok: false, reason: "banned" });
    expect(store.join(CODE, "Other", "10.0.0.5").ok).toBe(true);
  });

  test("ban blocks the person's personal invite from any device", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    const kiran = joined(store.join(invite.invite.code, "", "10.0.0.2"));
    store.ban(kiran.session.seatId);
    expect(store.join(invite.invite.code, "", "10.0.0.99")).toEqual({ ok: false, reason: "banned" });
  });

  test("a wrong code from a banned device is still just a wrong code", () => {
    const { store } = storeAt();
    const sita = joined(store.join(CODE, "Sita", "10.0.0.2"));
    store.ban(sita.session.seatId);
    expect(store.join("000001", "x", "10.0.0.2")).toEqual({ ok: false, reason: "bad-code" });
  });

  test("unban lets them back in; bans survive a snapshot and are cleared by reset", () => {
    const { store } = storeAt();
    const sita = joined(store.join(CODE, "Sita", "10.0.0.2"));
    const banned = store.ban(sita.session.seatId);
    if (!banned) throw new Error("expected ban");

    const restored = new SessionStore("000000", () => 0);
    restored.restore(JSON.parse(JSON.stringify(store.toSnapshot())));
    expect(restored.join(CODE, "Sita", "10.0.0.2")).toEqual({ ok: false, reason: "banned" });

    expect(store.unban(banned.ban.id)).toBe(true);
    expect(store.join(CODE, "Sita", "10.0.0.2").ok).toBe(true);

    restored.reset("222222");
    expect(restored.listBans()).toEqual([]);
  });
});

describe("SessionStore suspensions", () => {
  test("a suspension blocks the device and invite until it lifts by itself", () => {
    const { store, advance } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    const kiran = store.join(invite.invite.code, "", "10.0.0.2");
    if (!kiran.ok) throw new Error("expected join");

    const result = store.ban(kiran.session.seatId, 15 * 60_000);
    expect(result?.ban.until).toBe(15 * 60_000);
    expect(store.join(CODE, "Other", "10.0.0.2")).toEqual({ ok: false, reason: "banned" });
    expect(store.join(invite.invite.code, "", "10.0.0.9")).toEqual({ ok: false, reason: "banned" });

    advance(15 * 60_000);
    expect(store.listBans()).toEqual([]);
    expect(store.join(invite.invite.code, "", "10.0.0.2").ok).toBe(true);
  });

  test("a ban without a duration never lifts by itself", () => {
    const { store, advance } = storeAt();
    const sita = store.join(CODE, "Sita", "10.0.0.2");
    if (!sita.ok) throw new Error("expected join");
    store.ban(sita.session.seatId);
    advance(7 * 24 * 60 * 60_000);
    expect(store.join(CODE, "Sita", "10.0.0.2")).toEqual({ ok: false, reason: "banned" });
  });

  test("a suspension that ran out while the server was off is gone after restore", () => {
    const { store } = storeAt(0);
    const sita = store.join(CODE, "Sita", "10.0.0.2");
    if (!sita.ok) throw new Error("expected join");
    store.ban(sita.session.seatId, 60_000);
    const restored = new SessionStore("000000", () => 60_001);
    restored.restore(JSON.parse(JSON.stringify(store.toSnapshot())));
    expect(restored.listBans()).toEqual([]);
  });
});

describe("SessionStore shared-code policy", () => {
  test("closed: the shared code is refused, personal invites still work", () => {
    const { store } = storeAt();
    const invite = store.createInvite("Kiran");
    if (!invite.ok) throw new Error("expected invite");
    expect(store.join(CODE, "Sita", "10.0.0.2", "closed")).toEqual({ ok: false, reason: "invite-only" });
    expect(store.join(invite.invite.code, "", "10.0.0.3", "closed").ok).toBe(true);
  });

  test("approval: a valid newcomer is sent to the host, with the name already checked", () => {
    const { store } = storeAt();
    store.join(CODE, "Ravi", "10.0.0.5");
    expect(store.join(CODE, "  Sita ", "10.0.0.2", "approval")).toEqual({ ok: false, reason: "needs-approval", name: "Sita" });
    expect(store.join(CODE, "ravi", "10.0.0.2", "approval")).toEqual({ ok: false, reason: "name-taken" });
    expect(store.join("000001", "Sita", "10.0.0.2", "approval")).toEqual({ ok: false, reason: "bad-code" });
    expect(store.listPeople()).toHaveLength(1);
  });

  test("a device that already has a seat takes it back without asking", () => {
    const { store } = storeAt();
    const first = store.join(CODE, "Sita", "10.0.0.2");
    if (!first.ok) throw new Error("expected join");
    const again = store.join(CODE, "", "10.0.0.2", "approval");
    expect(again.ok && again.session.seatId).toBe(first.session.seatId);
  });

  test("admit seats an approved person, re-checking name and bans", () => {
    const { store } = storeAt();
    expect(store.admit("Sita", "10.0.0.2").ok).toBe(true);
    expect(store.admit("sita", "10.0.0.3")).toEqual({ ok: false, reason: "name-taken" });

    const ravi = store.join(CODE, "Ravi", "10.0.0.4");
    if (!ravi.ok) throw new Error("expected join");
    store.ban(ravi.session.seatId);
    expect(store.admit("Ravi Again", "10.0.0.4")).toEqual({ ok: false, reason: "banned" });
  });
});
