import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "../sessions";

// The App saves to JT_DATA_DIR, so each run gets a throwaway folder before the App is loaded.
const dataDir = mkdtempSync(join(tmpdir(), "jt-host-routes-"));
process.env.JT_DATA_DIR = dataDir;
const { App } = await import("../app");
const { hostRoutes } = await import("./host");

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

let app: InstanceType<typeof App>;
let emma: Session;
let jack: Session;

function seat(name: string, ip: string): Session {
  const invite = app.sessions.createInvite(name);
  if (!invite.ok) throw new Error(`Couldn't invite ${name}`);
  const joined = app.sessions.join(invite.invite.code, "", ip);
  if (!joined.ok) throw new Error(`Couldn't seat ${name}`);
  return joined.session;
}

// A request from a phone on the LAN, or (with no session) from the host machine itself.
async function call(method: string, path: string, session: Session | null, body?: unknown): Promise<Response> {
  const fromHost = session === null;
  const url = fromHost ? `http://localhost:3000${path}` : `http://192.168.1.50:3000${path}`;
  const request = new Request(url, {
    method,
    headers: { Host: new URL(url).host, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await hostRoutes({ request, pathname: path, ip: fromHost ? "127.0.0.1" : session.ip, seatToken: undefined, session, app });
  if (!response) throw new Error(`No host route answered ${method} ${path}`);
  return response;
}

beforeEach(() => {
  app = new App({ youtubeApiKey: null, onNewSession: () => {}, onNetworkChange: () => {} });
  app.startNewSession();
  emma = seat("Emma", "192.168.1.50");
  jack = seat("Jack", "192.168.1.51");
});

describe("host routes for co-hosts", () => {
  test("a guest who isn't a co-host is refused", async () => {
    const response = await call("POST", "/api/host/song-limit", emma, { minutes: 20 });
    expect(response.status).toBe(403);
    expect(app.settings.maxSongMinutes).not.toBe(20);
  });

  test("the host appoints a co-host, who can then use the host's controls", async () => {
    expect((await call("POST", `/api/host/cohosts/${emma.seatId}`, null)).status).toBe(204);
    expect((await call("POST", "/api/host/song-limit", emma, { minutes: 20 })).status).toBe(204);
    expect(app.settings.maxSongMinutes).toBe(20);
    expect((await call("GET", "/api/host/people", emma)).status).toBe(200);
  });

  test("host-only powers stay with the host", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    await call("POST", `/api/host/cohosts/${jack.seatId}`, null);
    expect((await call("POST", "/api/host/new-session", emma)).status).toBe(403);
    expect((await call("DELETE", `/api/host/cohosts/${jack.seatId}`, emma)).status).toBe(403);
    expect((await call("POST", `/api/host/people/${jack.seatId}/kick`, emma)).status).toBe(403);
    expect(app.sessions.listPeople().some((person) => person.seatId === jack.seatId)).toBe(true);
  });

  test("a co-host can kick a guest", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", `/api/host/people/${jack.seatId}/kick`, emma)).status).toBe(204);
    expect(app.sessions.listPeople().some((person) => person.seatId === jack.seatId)).toBe(false);
  });

  test("removing a co-host takes their powers away at once", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    await call("DELETE", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", "/api/host/song-limit", emma, { minutes: 20 })).status).toBe(403);
  });

  test("playback controls need a deck to carry them out", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", "/api/host/control", emma, { action: "pause" })).status).toBe(409);
    expect((await call("POST", "/api/host/control", emma, { action: "explode" })).status).toBe(400);
    expect((await call("POST", "/api/host/control", emma, { action: "volume", volume: 101 })).status).toBe(400);
  });

  test("personal invites stay with the host: a co-host can't list, create or revoke them", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    const invite = app.sessions.createInvite("Olivia");
    if (!invite.ok) throw new Error("Couldn't invite Olivia");
    expect((await call("GET", "/api/host/invites", emma)).status).toBe(403);
    expect((await call("POST", "/api/host/invites", emma, { name: "Liam" })).status).toBe(403);
    expect((await call("DELETE", `/api/host/invites/${invite.invite.code}`, emma)).status).toBe(403);
  });

  test("a co-host sees names, not other guests' addresses or devices", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    const forCohost = JSON.stringify(await (await call("GET", "/api/host/people", emma)).json());
    expect(forCohost).toContain("Jack");
    expect(forCohost).not.toContain(jack.ip);
    expect(JSON.stringify(await (await call("GET", "/api/host/people", null)).json())).toContain(jack.ip);
  });

  test("kicking a co-host ends their role, so their slot frees up", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    await call("POST", `/api/host/people/${emma.seatId}/kick`, null);
    expect(app.cohosts.view(0)).toEqual([]);
  });

  test("appointing someone who has left is refused", async () => {
    expect((await call("POST", "/api/host/cohosts/nobody", null)).status).toBe(404);
  });
});
