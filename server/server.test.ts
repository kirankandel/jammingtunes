import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The App saves to JT_DATA_DIR, so each run gets a throwaway folder before the App is loaded.
const dataDir = mkdtempSync(join(tmpdir(), "jt-server-"));
process.env.JT_DATA_DIR = dataDir;
const { App } = await import("./app");
const { serveOn } = await import("./server");

const app = new App({ youtubeApiKey: null, onNewSession: () => {}, onNetworkChange: () => {} });
let server: ReturnType<typeof serveOn>;
let origin: string;

beforeAll(() => {
  server = serveOn(app, 0);
  app.port = server.port!;
  origin = `http://127.0.0.1:${app.port}`;
});

afterAll(async () => {
  await server.stop(true);
  app.shutdown();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("on the host's computer", () => {
  test("the guest pages lead to the host deck", async () => {
    for (const path of ["/", "/index.html", "/room.html"]) {
      const response = await fetch(origin + path, { redirect: "manual" });
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(`http://localhost:${app.port}/player.html`);
    }
  });

  test("the deck itself opens, but through the Wi-Fi address it moves to localhost", async () => {
    expect((await fetch(`${origin}/player.html`, { redirect: "manual" })).status).toBe(200);
    const viaWifi = await fetch(`${origin}/player.html`, { redirect: "manual", headers: { Host: `192.168.1.10:${app.port}` } });
    expect(viaWifi.headers.get("location")).toBe(`http://localhost:${app.port}/player.html`);
  });

  test("a second deck can tell that one is already open", async () => {
    const deckOpen = async () => (await (await fetch(`${origin}/api/hosting`)).json()).deckOpen;
    expect(await deckOpen()).toBe(false);
    const deck = new WebSocket(`${origin.replace("http", "ws")}/ws/player`);
    await new Promise((resolve) => (deck.onmessage = resolve));
    expect(await deckOpen()).toBe(true);
    const closed = new Promise((resolve) => (deck.onclose = resolve));
    deck.close();
    await closed;
    expect(await deckOpen()).toBe(false);
  });

  test("a seat taken there before no longer works", async () => {
    const seated = app.sessions.join(app.sessions.accessCode, "Emma", "127.0.0.1");
    if (!seated.ok) throw new Error("Couldn't seat Emma");
    const headers = { cookie: `jt_seat=${seated.token}` };
    expect((await fetch(`${origin}/api/me`, { headers })).status).toBe(401);
    expect((await fetch(`${origin}/ws`, { headers })).status).toBe(401);
  });
});
