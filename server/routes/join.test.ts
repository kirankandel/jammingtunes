import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The App saves to JT_DATA_DIR, so each run gets a throwaway folder before the App is loaded.
const dataDir = mkdtempSync(join(tmpdir(), "jt-join-routes-"));
process.env.JT_DATA_DIR = dataDir;
const { App } = await import("../app");
const { joinRoutes } = await import("./join");

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

const EMMA_IP = "192.168.1.50";
const HOST_IP = "127.0.0.1";
let app: InstanceType<typeof App>;

async function call(method: string, path: string, { ip = EMMA_IP, cookie = "", body }: { ip?: string; cookie?: string; body?: unknown } = {}) {
  const request = new Request(`http://192.168.1.10:3000${path}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await joinRoutes({ request, pathname: path, ip, seatToken: undefined, session: null, app });
  if (!response) throw new Error(`No join route answered ${method} ${path}`);
  return response;
}

function cookieValue(response: Response, name: string): string | undefined {
  for (const header of response.headers.getSetCookie()) {
    const match = new RegExp(`^${name}=([^;]+)`).exec(header);
    if (match) return match[1];
  }
  return undefined;
}

// Emma joins with a personal invite; her browser keeps the device cookie it was given.
async function emmaJoins(): Promise<string> {
  const invite = app.sessions.createInvite("Emma");
  if (!invite.ok) throw new Error("Couldn't invite Emma");
  const response = await call("POST", "/api/join", { body: { code: invite.invite.code, name: "" } });
  expect(response.status).toBe(200);
  const device = cookieValue(response, "jt_device");
  if (!device) throw new Error("No device cookie was set");
  return `jt_device=${device}`;
}

beforeEach(() => {
  app = new App({ youtubeApiKey: null, onNewSession: () => {}, onNetworkChange: () => {} });
  app.startNewSession();
});

describe("remembered devices", () => {
  test("a device that joined before comes back in a new session without a code", async () => {
    const device = await emmaJoins();
    app.startNewSession();
    expect(app.sessions.listPeople()).toEqual([]);

    const response = await call("POST", "/api/rejoin", { cookie: device });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "Emma" });
    expect(cookieValue(response, "jt_seat")).toBeTruthy();
    expect(app.sessions.listPeople().map((person) => person.name)).toEqual(["Emma"]);
  });

  test("a device that never joined, or has no cookie, still needs the code", async () => {
    expect((await call("POST", "/api/rejoin")).status).toBe(404);
    expect((await call("POST", "/api/rejoin", { cookie: "jt_device=made-up" })).status).toBe(404);
  });

  test("a guest the host removed can't reload their way back in", async () => {
    const device = await emmaJoins();
    const [emma] = app.sessions.listPeople();
    const removed = app.sessions.kick(emma!.seatId);
    if (removed) app.onPersonRemoved(removed, "kick");
    expect((await call("POST", "/api/rejoin", { cookie: device })).status).toBe(404);
  });

  test("the remembered key is never stored as-is", async () => {
    const device = await emmaJoins();
    const key = device.split("=")[1]!;
    expect(JSON.stringify(app.rememberedDevices.toSnapshot())).not.toContain(key);
  });
});

describe("revoking an invite", () => {
  test("forgets the person's device even when they aren't in the room", async () => {
    const invite = app.sessions.createInvite("Emma");
    if (!invite.ok) throw new Error("Couldn't invite Emma");
    const { code } = invite.invite;
    const joined = await call("POST", "/api/join", { body: { code, name: "" } });
    const device = `jt_device=${cookieValue(joined, "jt_device")}`;
    const [emma] = app.sessions.listPeople();
    app.sessions.kick(emma!.seatId); // gone from the room, but the device is still remembered

    const { hostRoutes } = await import("./host");
    const path = `/api/host/invites/${code}`;
    const request = new Request(`http://localhost:3000${path}`, { method: "DELETE", headers: { Host: "localhost:3000" } });
    expect((await hostRoutes({ request, pathname: path, ip: "127.0.0.1", seatToken: undefined, session: null, app }))?.status).toBe(204);
    expect((await call("POST", "/api/rejoin", { cookie: device })).status).toBe(404);
  });
});

describe("remembered devices and invite-only", () => {
  test("with Shared QR off, only someone whose personal invite still exists comes back", async () => {
    const device = await emmaJoins(); // joined with a personal invite
    app.settings.sharedQr = false;
    const [emma] = app.sessions.listPeople();
    app.sessions.kick(emma!.seatId);
    expect((await call("POST", "/api/rejoin", { cookie: device })).status).toBe(200);

    app.startNewSession(); // new session: the invite is gone
    app.settings.sharedQr = false;
    const refused = await call("POST", "/api/rejoin", { cookie: device });
    expect(refused.status).toBe(409);
    expect((await refused.json()).reason).toBe("invite-only");
  });
});

describe("the host's computer", () => {
  test("can't join with the shared code or a personal invite", async () => {
    const invite = app.sessions.createInvite("Emma");
    if (!invite.ok) throw new Error("Couldn't invite Emma");
    for (const code of [app.sessions.accessCode, invite.invite.code]) {
      const response = await call("POST", "/api/join", { ip: HOST_IP, body: { code, name: "Jack" } });
      expect(response.status).toBe(403);
      expect((await response.json()).reason).toBe("host-machine");
    }
    expect(app.sessions.listPeople()).toEqual([]);
    expect(app.joinRequests.list()).toEqual([]);
  });

  test("can't come back as someone it joined as before", async () => {
    const device = await emmaJoins();
    app.startNewSession();
    expect((await call("POST", "/api/rejoin", { ip: HOST_IP, cookie: device })).status).toBe(403);
    expect(app.sessions.listPeople()).toEqual([]);
  });

  test("can join when that's allowed for testing", async () => {
    app = new App({ youtubeApiKey: null, allowHostAsGuest: true, onNewSession: () => {}, onNetworkChange: () => {} });
    app.settings.sharedQr = true;
    const response = await call("POST", "/api/join", { ip: HOST_IP, body: { code: app.sessions.accessCode, name: "Jack" } });
    expect(response.status).toBe(202);
  });
});
