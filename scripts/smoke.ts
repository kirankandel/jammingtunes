// End-to-end smoke check: starts a throwaway server and walks the main flows over real HTTP and
// WebSockets: joining with approval, fair queue order, search access, removal and blocking.
// Adding songs and searching reach YouTube, so this needs an internet connection.
// Run with: bun run smoke

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 3990;
const HOST = `http://localhost:${PORT}`;
const hostHeaders = { Origin: HOST, "Content-Type": "application/json" };
const VIDEOS = ["dQw4w9WgXcQ", "JGwWNGJdvx8", "kJQP7kiw5Fk"];

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
}

const dataDir = mkdtempSync(join(tmpdir(), "jt-smoke-"));
const server = Bun.spawn(["bun", "server/index.ts", "--port", String(PORT), "--no-open"], {
  env: { ...process.env, JT_DATA_DIR: dataDir },
  stdout: "pipe",
  stderr: "inherit",
});

try {
  const banner = await readBanner(server.stdout);
  const code = banner.match(/Session code\s+(\d{3}) (\d{3})/)?.slice(1).join("");
  const lanIp = banner.match(/Guests join at http:\/\/([\d.]+):/)?.[1];
  if (!code || !lanIp) throw new Error("Smoke needs a network connection: no LAN address in the banner.");
  const GUEST = `http://${lanIp}:${PORT}`;
  console.log("Smoke check against a fresh session\n");

  const deck = await openDeck();
  const json = { "Content-Type": "application/json" };

  // Joining with the shared code asks the host first.
  const ask = await fetch(`${GUEST}/api/join`, { method: "POST", headers: json, body: JSON.stringify({ code, name: "Sita" }) });
  const { requestId } = await ask.json();
  check("shared code waits for the host", ask.status === 202, `status ${ask.status}`);
  check("a guest device can't approve", (await fetch(`${GUEST}/api/host/requests/${requestId}/approve`, { method: "POST" })).status === 403);
  check("host approves", (await fetch(`${HOST}/api/host/requests/${requestId}/approve`, { method: "POST", headers: hostHeaders })).ok);
  const seat = (await fetch(`${GUEST}/api/join/requests/${requestId}`)).headers.get("set-cookie")?.split(";")[0];
  check("guest gets a seat", Boolean(seat));
  const guestHeaders = { ...json, cookie: seat ?? "" };

  // Search is for seated people only.
  check("search refuses strangers", (await fetch(`${GUEST}/api/search?q=despacito`)).status === 401);
  const search = await fetch(`${GUEST}/api/search?q=despacito`, { headers: guestHeaders });
  check("search works for a guest", search.ok && (await search.json()).results.length > 0, `status ${search.status}`);

  // Fair order: host adds two, the guest's one still goes second.
  for (const link of VIDEOS.slice(0, 2)) {
    await fetch(`${HOST}/api/host/queue`, { method: "POST", headers: hostHeaders, body: JSON.stringify({ link }) });
  }
  const added = await fetch(`${GUEST}/api/queue`, { method: "POST", headers: guestHeaders, body: JSON.stringify({ link: VIDEOS[2] }) });
  check("guest adds a song", added.ok, `status ${added.status}`);
  await Bun.sleep(200);
  // Nothing plays until the deck starts the session, so all three are still queued.
  const order = deck.room.queue.map((t: { videoId: string }) => t.videoId);
  check("fair order: host, guest, host", order.join() === [VIDEOS[0], VIDEOS[2], VIDEOS[1]].join(), order.join());

  // The host can remove any song, and blocking someone clears their songs.
  const hostSong = deck.room.queue.find((t: { videoId: string }) => t.videoId === VIDEOS[1]);
  check("host removes a song", (await fetch(`${HOST}/api/host/queue/${hostSong.id}`, { method: "DELETE", headers: hostHeaders })).ok);
  const sita = deck.people.people.find((p: { name: string }) => p.name === "Sita");
  const ban = await fetch(`${HOST}/api/host/people/${sita.seatId}/ban`, { method: "POST", headers: hostHeaders, body: "{}" });
  await Bun.sleep(200);
  const sitaLeft = deck.room.queue.filter((t: { addedBy: { seatId: string } }) => t.addedBy.seatId === sita.seatId).length;
  check("blocking clears their songs, not the host's", ban.ok && sitaLeft === 0 && deck.room.queue.length === 1, `${sitaLeft} of hers left`);
  const again = await fetch(`${GUEST}/api/join`, { method: "POST", headers: json, body: JSON.stringify({ code, name: "Sita" }) });
  check("a blocked device can't rejoin", again.status === 403, `status ${again.status}`);

  deck.close();
} catch (error) {
  failures++;
  console.error(`  FAIL ${error instanceof Error ? error.message : error}`);
} finally {
  server.kill();
  await server.exited;
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nAll smoke checks passed." : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);

async function readBanner(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + 10_000;
  for await (const chunk of stream) {
    text += decoder.decode(chunk);
    if (/Guests join at|No network connection/.test(text)) return text;
    if (Date.now() > deadline) break;
  }
  throw new Error(`Server didn't start:\n${text}`);
}

async function openDeck() {
  const state = { room: null as any, people: null as any, close: () => socket.close() };
  const socket = new WebSocket(`ws://localhost:${PORT}/ws/player`, { headers: { Origin: HOST } } as any);
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data as string);
    if (message.type === "room") state.room = message.room;
    if (message.type === "people") state.people = message.people;
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("Couldn't open the deck's WebSocket."));
  });
  await Bun.sleep(200);
  return state;
}
