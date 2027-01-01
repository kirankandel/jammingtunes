// End-to-end check: a throwaway server, the host deck and a guest phone page in headless Chrome,
// walking joining, the queue, playback, reactions, votes, chat mentions, shout-outs, co-hosts, polls, TV mode and
// remembered devices. Needs Chrome and an internet connection (songs come from YouTube).
// Run with: bun run e2e   (set CHROME to the browser's path if it isn't in the usual place)

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestServer } from "./test-server";

const PORT = 3991;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const { code: CODE, lanIp: LAN, stop } = await startTestServer(PORT, "e2e");
const HOST = `http://localhost:${PORT}`;
const GUEST = `http://${LAN}:${PORT}`;
const LOOP = `http://127.0.0.1:${PORT}`;
const profileDir = mkdtempSync(join(tmpdir(), "jt-e2e-chrome-"));
let proc: ReturnType<typeof Bun.spawn> | undefined;
const results: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail = "") {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

try {
const json = { "Content-Type": "application/json" };
const hostH = { Origin: HOST, ...json };
const host = (method: string, path: string, body?: unknown) => fetch(HOST + path, { method, headers: hostH, body: body ? JSON.stringify(body) : undefined });
const as = (base: string, seat: string) => (method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { ...json, cookie: `jt_seat=${seat}` }, body: body ? JSON.stringify(body) : undefined });
const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().map((c) => new RegExp(`^${name}=([^;]+)`).exec(c)?.[1]).find(Boolean);

// --- Joining -------------------------------------------------------------------------------
const badCode = await fetch(GUEST + "/api/join", { method: "POST", headers: json, body: JSON.stringify({ code: "000000", name: "Zed" }) });
check("wrong code is refused", badCode.status === 401);
const ask = await (await fetch(GUEST + "/api/join", { method: "POST", headers: json, body: JSON.stringify({ code: CODE, name: "Emma" }) })).json();
check("shared code asks the host for approval", Boolean(ask.pending && ask.requestId));
const people0 = await (await host("GET", "/api/host/people")).json();
check("host sees Emma waiting", people0.waiting.some((w: any) => w.name === "Emma"));
await host("POST", `/api/host/requests/${ask.requestId}/approve`);
const approved = await fetch(`${GUEST}/api/join/requests/${ask.requestId}`);
const emma = cookieOf(approved, "jt_seat")!;
const emmaDevice = cookieOf(approved, "jt_device")!;
check("approved guest gets a seat and a remembered-device cookie", Boolean(emma && emmaDevice));
const inv = await (await host("POST", "/api/host/invites", { name: "Jack" })).json();
const jackJoin = await fetch(LOOP + "/api/join", { method: "POST", headers: json, body: JSON.stringify({ code: inv.accessCode ?? inv.invite?.accessCode, name: "" }) });
const jack = cookieOf(jackJoin, "jt_seat")!;
check("personal invite seats Jack straight away", jackJoin.status === 200 && Boolean(jack));
const E = as(GUEST, emma), K = as(LOOP, jack);
const jws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie: `jt_seat=${jack}`, Origin: LOOP } } as any);
await new Promise((r) => (jws.onopen = r));
let jackRoom: any = null; let progressMessages = 0; let roomMessages = 0;
jws.onmessage = (e) => { const m = JSON.parse(e.data as string); if (m.room) { jackRoom = m.room; roomMessages++; } if (m.type === "progress") progressMessages++; };

// --- Queue rules ---------------------------------------------------------------------------
const vids = ["fJ9rUzIMcZQ", "hTWKbfoikeg", "kJQP7kiw5Fk", "JGwWNGJdvx8", "60ItHLz5WEA", "RgKAFK5djSk", "CevxZvSJLk8", "OPf0YbXqDm0"];
for (const v of vids.slice(0, 4)) await E("POST", "/api/queue", { link: v });
// Past the cap of 4, a song is saved for later instead of queued; it goes in when one of hers plays.
const savedVid = "9bZkp7q19f0";
const fifth = await E("POST", "/api/queue", { link: savedVid });
const fifthBody = await fifth.json();
check("a guest's 5th song is saved for later, not queued", fifth.status === 202 && fifthBody.saved?.videoId === savedVid, `5th add → ${fifth.status}`);
for (const v of vids.slice(4, 6)) await K("POST", "/api/queue", { link: v });
await host("POST", "/api/host/queue", { link: vids[6] });
await Bun.sleep(300);
const owners = jackRoom.queue.map((t: any) => t.addedBy.name);
check("queue takes turns, one song per person per round", owners.slice(0, 3).sort().join() === "Emma,Host,Jack", owners.join(" → "));
const dup = await K("POST", "/api/queue", { link: vids[0] });
check("a song already queued can't be added twice", dup.status >= 400, `→ ${dup.status}`);

// --- Deck in a real browser ----------------------------------------------------------------
proc = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--autoplay-policy=no-user-gesture-required", "--remote-debugging-port=9751", `--user-data-dir=${profileDir}`, "about:blank"], { stderr: "ignore", stdout: "ignore" });
let t: any; for (let i = 0; i < 40 && !t; i++) { await Bun.sleep(250); try { t = (await (await fetch("http://127.0.0.1:9751/json")).json()).find((x: any) => x.type === "page"); } catch {} }
async function tab(u: string) {
  const c = new WebSocket(u); await new Promise((r) => (c.onopen = r)); let id = 0; const w = new Map<number, (v: any) => void>();
  c.onmessage = (e) => { const m = JSON.parse(e.data as string); w.get(m.id)?.(m.result); };
  const cdp = (method: string, params = {}) => new Promise<any>((r) => { const i = ++id; w.set(i, r); c.send(JSON.stringify({ id: i, method, params })); });
  return { cdp, ev: async (e: string) => (await cdp("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.value };
}
const deck = await tab(t.webSocketDebuggerUrl);
await deck.cdp("Page.enable"); await deck.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await deck.cdp("Page.navigate", { url: HOST + "/player.html" }); await Bun.sleep(2500);
await deck.ev(`localStorage.clear()`);
await deck.ev(`[...document.querySelectorAll("button")].find(b=>/Start the session/.test(b.textContent))?.click()`); await Bun.sleep(7000);
check("deck starts playing the first song", jackRoom.nowPlaying?.status === "playing", jackRoom.nowPlaying?.track.title.slice(0, 30));
check(
  "when her song plays, Emma's saved song joins Up next",
  jackRoom.nowPlaying?.track.addedBy.name === "Emma" && jackRoom.queue.some((t: any) => t.videoId === savedVid && t.addedBy.name === "Emma"),
);
await deck.ev(`document.getElementById("tab-settings").click()`);
const gap = await deck.ev(`(()=>{const [a,b]=[...document.querySelectorAll(".mode-option")].map(o=>o.getBoundingClientRect()); return Math.round(b.left-a.right)})()`);
check("mode switch options have a gap between them", gap >= 3, `${gap}px`);
await deck.ev(`document.getElementById("tab-join").click()`);
check("the deck says who's here", (await deck.ev(`document.getElementById("deck-here").textContent`)) === "Jack is here", await deck.ev(`document.getElementById("deck-here").textContent`));

// --- Phone in a real browser ---------------------------------------------------------------
const nt = await (await fetch("http://127.0.0.1:9751/json/new?about:blank", { method: "PUT" })).json();
const ph = await tab(nt.webSocketDebuggerUrl);
await ph.cdp("Page.enable"); await ph.cdp("Network.enable");
for (const [name, value] of [["jt_seat", emma], ["jt_device", emmaDevice]]) await ph.cdp("Network.setCookie", { name, value, domain: LAN, path: "/" });
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await ph.cdp("Page.navigate", { url: GUEST + "/room.html" }); await Bun.sleep(3000);
check("phone shows Emma's room", (await ph.ev(`document.getElementById("guest-name").textContent`)) === "Emma");
check("phone lists who's in the room", /Jack/.test(await ph.ev(`document.getElementById("online-list").textContent`)));
const times = async () => await ph.ev(`document.getElementById("now-times").hidden ? "hidden" : document.getElementById("now-position").textContent + "/" + document.getElementById("now-duration").textContent`);
const firstTimes = await times();
await Bun.sleep(2200);
const laterTimes = await times();
check("phone shows the song's time, counting up", /^\d+:\d\d\/\d+:\d\d$/.test(firstTimes) && firstTimes !== laterTimes && firstTimes.split("/")[1] !== "0:00", `${firstTimes} → ${laterTimes}`);

// --- Lyrics: Bohemian Rhapsody has timed lyrics on lrclib.net that match the video's length ---
for (let i = 0; i < 20 && !jackRoom.lyrics; i++) await Bun.sleep(500);
check("the room gets timed lyrics for the playing song", jackRoom.lyrics?.kind === "synced" && jackRoom.lyrics.trackId === jackRoom.nowPlaying?.track.id, `${jackRoom.lyrics?.kind ?? "none"}, ${jackRoom.lyrics?.lines.length ?? 0} lines`);
await Bun.sleep(1500);
check("the deck shows the current line over the video", (await deck.ev(`!document.getElementById("lyrics-layer").hidden && document.getElementById("lyrics-current").textContent.length > 0`)) === true);
check("the phone shows lyrics, open", (await ph.ev(`(()=>{const l=document.getElementById("lyrics"); return [l.hidden, l.open, document.getElementById("lyrics-kind").textContent].join()})()`)) === "false,true,in time");
await Bun.sleep(1200);
check("the phone highlights the line being sung", (await ph.ev(`document.querySelectorAll('#lyrics-lines [aria-current="true"]').length`)) === 1);
await ph.ev(`document.querySelector("#lyrics > summary").click()`); await ph.ev(`location.reload()`); await Bun.sleep(2500);
check("a guest who folds the lyrics keeps them folded", (await ph.ev(`document.getElementById("lyrics").open`)) === false);
await ph.ev(`document.querySelector("#lyrics > summary").click()`);
await deck.ev(`document.getElementById("tab-settings").click()`); await Bun.sleep(200);
await deck.ev(`document.getElementById("lyrics-toggle").click()`); await Bun.sleep(1000);
check("turning lyrics off hides them everywhere", jackRoom.lyricsOn === false && jackRoom.lyrics === null && (await ph.ev(`document.getElementById("lyrics").hidden`)) === true && (await deck.ev(`document.getElementById("lyrics-layer").hidden`)) === true);
await deck.ev(`document.getElementById("lyrics-toggle").click()`); await Bun.sleep(1000);
check("turning them back on brings them back", jackRoom.lyrics?.kind === "synced");

// On a laptop the lyrics give up their room first, so the column with the song and its buttons never scrolls.
for (const queueFolded of [false, true]) for (const [width, height] of [[1440, 900], [1440, 790], [1280, 720]]) {
  await ph.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
  await ph.ev(`(()=>{const b=document.getElementById("fold-queue"); if((b.getAttribute("aria-expanded")==="false")!==${queueFolded}) b.click()})()`); await Bun.sleep(200);
  const [fits, lyricsHeight, columnHeight, contentHeight] = await ph.ev(`(()=>{const d=document.querySelector(".deck"), l=document.getElementById("lyrics-lines"); return [d.scrollHeight<=d.clientHeight, l.clientHeight, d.clientHeight, d.scrollHeight]})()`);
  check(`the song column fits a ${width}x${height} window, lyrics included${queueFolded ? ", under a folded queue" : ""}`, fits && lyricsHeight >= 60, `${contentHeight} in ${columnHeight}, lyrics ${lyricsHeight}`);
}
await ph.ev(`document.getElementById("fold-queue").click()`);
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await Bun.sleep(300);

await deck.ev(`document.getElementById("tab-join").click()`); await Bun.sleep(200);

// --- Flicker: list rows survive progress updates --------------------------------------------
await ph.ev(`window.__added=0;new MutationObserver(r=>r.forEach(x=>window.__added+=x.addedNodes.length)).observe(document.getElementById("tracks"),{childList:true})`);
await deck.ev(`window.__added=0;new MutationObserver(r=>r.forEach(x=>window.__added+=x.addedNodes.length)).observe(document.getElementById("upnext"),{childList:true})`);
const before = { p: progressMessages, r: roomMessages };
// The same wait watches the video for YouTube's captions; its lines come and go, so it looks often.
const videoTarget = (await (await fetch("http://127.0.0.1:9751/json")).json()).find((x: any) => x.type === "iframe" && /youtube/.test(x.url));
const video = videoTarget && (await tab(videoTarget.webSocketDebuggerUrl));
const captionsSeen = new Set<string>();
for (const until = Date.now() + 12000; Date.now() < until; await Bun.sleep(300)) {
  const caption = await video?.ev(`[...document.querySelectorAll(".ytp-caption-segment")].map(e=>e.textContent).join(" ")`);
  if (caption) captionsSeen.add(caption);
}
check("YouTube's own captions don't show under our lyrics", Boolean(video) && captionsSeen.size === 0, video ? [...captionsSeen].join(" / ") : "couldn't look inside the video");
check("progress arrives as small messages, not full rooms", progressMessages - before.p >= 2 && roomMessages - before.r <= 1, `${progressMessages - before.p} progress, ${roomMessages - before.r} room`);
check("no list rows rebuilt during playback (no flicker)", (await ph.ev("window.__added")) === 0 && (await deck.ev("window.__added")) === 0);

// --- Reactions, skip vote, requests ---------------------------------------------------------
await E("POST", "/api/react", { reaction: "love" }); await Bun.sleep(1100);
await K("POST", "/api/react", { reaction: "love" }); await Bun.sleep(500);
const loves = () => (jackRoom.reactions?.love ?? []) as string[];
check("reactions are counted, one per person", loves().length === 2 && new Set(loves()).size === 2, `${loves().length} loves`);
await Bun.sleep(1100);
const reactionButtons = (page: typeof ph, root: string) => page.ev(`[...document.querySelectorAll("${root} button")].map(b=>b.querySelector(".reaction-face").textContent+" "+b.getAttribute("aria-label").split(/[^A-Za-z]/)[0]).join()`);
const faces = [await reactionButtons(ph, "#reactions"), await reactionButtons(deck, "#deck-reactions")];
check("reaction buttons show emojis and still say their names", faces.every((shown) => shown === "❤️ Love,👎 Dislike,😠 Angry,😂 Funny"), faces.join(" | "));
await E("POST", "/api/react", { reaction: "love" }); await Bun.sleep(400);
check("reacting again doesn't count twice", loves().length <= 2 && new Set(loves()).size === loves().length, `${loves().length} loves`);
await E("POST", "/api/ask", { kind: "pause" }); await Bun.sleep(500);
check("host sees a guest's request to pause", /Emma/.test(await deck.ev(`document.getElementById("asks").textContent`)));
await deck.ev(`document.getElementById("play-pause").click()`); await Bun.sleep(2500);
check("pausing on the deck answers the request", (await deck.ev(`document.getElementById("asks").hidden`)) === true && jackRoom.nowPlaying?.status === "paused");
await deck.ev(`document.getElementById("play-pause").click()`); await Bun.sleep(2000);
const playingId = jackRoom.nowPlaying.track.id;
const v1 = await (await E("POST", "/api/skip-vote")).status;
await Bun.sleep(300);
check("one skip vote doesn't skip", jackRoom.nowPlaying?.track.id === playingId, `vote → ${v1}`);
await K("POST", "/api/skip-vote"); await Bun.sleep(1500);
check("half the room voting skips the song", jackRoom.nowPlaying?.track.id !== playingId);
const latestPlayed = (page: typeof ph) => page.ev(`document.querySelector("#history-list .history-meta")?.textContent ?? ""`);
check("a song voted off is tagged Skipped in Recently played", / · Skipped$/.test(await latestPlayed(ph)), await latestPlayed(ph));

// --- Phone tabs --------------------------------------------------------------------------------
const openView = (view: string) => ph.ev(`document.querySelector('#room-nav button[data-view="${view}"]')?.click()`);
const shownViews = () => ph.ev(`["turn","up-next","chat-label","quiz-label"].filter(id=>document.getElementById(id).checkVisibility()).join()`);
const hasDot = (view: string) => ph.ev(`document.querySelector('#room-nav button[data-view="${view}"]')?.dataset.unread === "true"`);
const chatUnread = () => hasDot("chat");
check("the phone opens on My turn alone", (await shownViews()) === "turn", await shownViews());
const seenViews: string[] = [];
let sideways = false;
for (const view of ["queue", "chat", "quiz", "turn"]) {
  await openView(view);
  seenViews.push(await shownViews());
  sideways ||= await ph.ev(`document.documentElement.scrollWidth > innerWidth`);
}
check("each phone tab shows only its own part", seenViews.join(" ") === "up-next chat-label quiz-label turn", seenViews.join(" "));
check("no phone tab scrolls sideways", !sideways);
await openView("chat");
await ph.ev(`document.getElementById("chat-input").value="half a thought"`);
await openView("queue");
await K("POST", "/api/chat", { text: "anyone about?" }); await Bun.sleep(700);
check("a new message puts a dot on the Chat tab", (await chatUnread()) === true);
await openView("chat");
check("opening Chat clears the dot, at the newest message", (await chatUnread()) === false && (await ph.ev(`(()=>{const l=document.getElementById("chat-list"); return l.scrollHeight-l.scrollTop-l.clientHeight<2})()`)) === true);
check("a half-typed message survives changing tabs", (await ph.ev(`document.getElementById("chat-input").value`)) === "half a thought");
await ph.ev(`document.getElementById("chat-input").value=""`);

// --- Guest page on a laptop ----------------------------------------------------------------------
// Emma's page in a short, wide window, where a handful of songs is already more than fits.
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 600, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(500);
const shelf = (): Promise<{ range: string; songs: string[]; open: number; back: boolean; more: boolean }> => ph.ev(`(()=>{const can=(turn)=>{const b=document.querySelector('#tracks-pager [data-turn="'+turn+'"]'); return b.checkVisibility() && !b.disabled}; return {range:document.querySelector("#tracks-pager [data-range]").textContent, songs:[...document.querySelectorAll("#tracks .spine")].filter(s=>s.checkVisibility()).map(s=>s.dataset.key), open:document.querySelectorAll("#tracks .spine.is-open").length, back:can("back"), more:can("more")}})()`);
const turnShelf = async (turn: string) => { await ph.ev(`document.querySelector('#tracks-pager [data-turn="${turn}"]').click()`); await Bun.sleep(150); return shelf(); };
const onScreen = (id: string) => ph.ev(`(()=>{const r=document.getElementById("${id}").getBoundingClientRect(); return r.top>=0 && r.bottom<=innerHeight})()`);
check("a laptop shows the turn, queue and chat together", (await shownViews()) === "turn,up-next,chat-label");
check("the laptop page itself doesn't scroll", (await ph.ev(`document.documentElement.scrollHeight <= innerHeight`)) === true);
const firstPage = await shelf();
check("a queue too long for the screen is split into pages, one song pulled out", firstPage.more && !firstPage.back && firstPage.open === 1 && firstPage.songs.length < jackRoom.queue.length, firstPage.range);
const secondPage = await turnShelf("more");
check("More songs carries on where the first page stopped", secondPage.back && secondPage.songs[0] === jackRoom.queue[firstPage.songs.length]?.id, secondPage.range);
await K("POST", "/api/chat", { text: "still here" }); await Bun.sleep(700);
check("the search box, chat box and queue page hold when the room updates", (await onScreen("link")) && (await onScreen("chat-input")) && (await shelf()).range === secondPage.range);
let lastPage = secondPage;
const turned = [...firstPage.songs, ...secondPage.songs];
while (lastPage.more && turned.length <= jackRoom.queue.length) { lastPage = await turnShelf("more"); turned.push(...lastPage.songs); }
check("turning every page shows each song once, in order", turned.join() === jackRoom.queue.map((t: any) => t.id).join(), lastPage.range);
while ((await shelf()).back) await turnShelf("back");
await ph.ev(`[...document.querySelectorAll("#tracks .spine-toggle")].filter(b=>b.checkVisibility())[1].click()`); await Bun.sleep(300);
check("clicking a spine pulls out that song instead", (await ph.ev(`[...document.querySelectorAll("#tracks .spine.is-open")].map(s=>s.dataset.key).join()`)) === firstPage.songs[1]);
const shownShelves = () => ph.ev(`["tracks","saved-tracks","history-list"].filter(id=>document.getElementById(id).checkVisibility()).join()`);
await ph.ev(`document.querySelector('#shelves [data-shelf="history"]').click()`); await Bun.sleep(200);
check("Played takes the queue's place, with Add again in reach", (await shownShelves()) === "history-list" && (await ph.ev(`document.querySelector("#history-list .text-button").checkVisibility({visibilityProperty:true})`)) === true, await shownShelves());
await ph.ev(`document.querySelector('#shelves [data-shelf="up"]').click()`); await Bun.sleep(200);
check("Up next comes back in its place", (await shownShelves()) === "tracks", await shownShelves());
const unreachable = await ph.ev(`[...document.querySelectorAll(".room button, .room input")].filter(b=>b.checkVisibility({visibilityProperty:true})).filter(b=>{b.scrollIntoView({block:"center"}); const r=b.getBoundingClientRect(); return r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth}).map(b=>b.id||b.textContent).join()`);
check("every control can be reached in a short window", unreachable === "", unreachable);
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await Bun.sleep(300);

// --- Chat and mentions ------------------------------------------------------------------------
await openView("chat");
await ph.ev(`(()=>{const i=document.getElementById("chat-input"); i.focus(); i.value="nice one @J"; i.setSelectionRange(i.value.length,i.value.length); i.dispatchEvent(new Event("input"));})()`); await Bun.sleep(200);
check("typing @J suggests Jack", (await ph.ev(`[...document.querySelectorAll(".mention-option")].map(o=>o.textContent).join()`)) === "@Jack");
await ph.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
await ph.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); await Bun.sleep(200);
check("Enter picks the name without sending", (await ph.ev(`document.getElementById("chat-input").value`)) === "nice one @Jack ");
await ph.ev(`document.getElementById("chat-form").requestSubmit()`); await Bun.sleep(700);
await K("POST", "/api/chat", { text: "thanks @Emma" }); await Bun.sleep(700);
check("mentions render bold in the person's colour", (await ph.ev(`[...document.querySelectorAll(".chat-mention")].every(m=>/name-tone-/.test(m.className) && getComputedStyle(m).fontWeight==="700")`)) === true);
check("a message mentioning you is highlighted", (await ph.ev(`document.querySelectorAll(".chat-item.is-mentioned").length`)) === 1);
check("the deck shows the chat with mentions", (await deck.ev(`document.querySelectorAll("#chat-list .chat-mention").length`)) === 2);
await deck.ev(`(()=>{const i=document.getElementById("chat-input"); i.value="hello from the deck"; document.getElementById("chat-form").requestSubmit();})()`); await Bun.sleep(1000);
check("the host can send a message from the deck", (await deck.ev(`[...document.querySelectorAll("#chat-list .chat-item")].some(i=>/hello from the deck/.test(i.textContent))`)) === true, await deck.ev(`document.getElementById("chat-status").hidden ? "" : document.getElementById("chat-status").textContent`));
check("guests see the host's message", /Host.*hello from the deck/.test(await ph.ev(`document.getElementById("chat-list").textContent`)));
const tooLong = await E("POST", "/api/chat", { text: "x".repeat(301) });
check("overlong chat messages are refused", tooLong.status === 400);

// --- Shout-outs ----------------------------------------------------------------------------------
// Emma and Jack love each of Emma's songs and the deck skips on: a host skip isn't a vote, so the
// streak holds. Three loved songs make her on fire, and her loves make her the crowd favourite.
let lovedSongs = 0;
for (let turn = 0; turn < 12 && lovedSongs < 3; turn++) {
  const now = jackRoom.nowPlaying;
  if (!now) break;
  if (now.track.addedBy.name === "Emma") {
    await E("POST", "/api/react", { reaction: "love" }); await Bun.sleep(1100);
    await K("POST", "/api/react", { reaction: "love" }); await Bun.sleep(400);
    lovedSongs++;
  }
  await deck.ev(`document.getElementById("skip").click()`); await Bun.sleep(2000);
}
check("a song the host skipped is tagged Skipped by host, on the phone and the deck", / · Skipped by host$/.test(await latestPlayed(ph)) && / · Skipped by host$/.test(await latestPlayed(deck)), await latestPlayed(ph));
const shoutOutText = (page: typeof ph) => page.ev(`[...document.querySelectorAll("#chat-list .chat-item.is-shout-out")].map(i=>i.textContent).join(" | ")`);
check("three loved songs put Emma on fire, in the phone's chat", /Emma is on fire: 3 crowd-pleasers in a row/.test(await shoutOutText(ph)), `${lovedSongs} loved`);
check("the deck's chat shows the shout-out too", /Emma is on fire/.test(await shoutOutText(deck)));
check("a shout-out is a line about Emma, not a message from her", (await ph.ev(`(()=>{const i=document.querySelector("#chat-list .chat-item.is-shout-out"); return [...i.children].map(c=>c.className).join() + "/" + i.querySelector(".chat-text .chat-name")?.textContent})()`)) === "chat-time,chat-text/Emma");
const banterText = (page: typeof ph) => page.ev(`[...document.querySelectorAll("#chat-list .chat-item.is-banter .chat-text")].map(i=>i.textContent).join(" | ")`);
const banterLines = (await banterText(ph)).split(" | ");
check("Emma gets teased, never twice with the same line, and the phone and the deck agree", banterLines.some((line: string) => /Emma/.test(line)) && new Set(banterLines).size === banterLines.length && (await banterText(deck)) === banterLines.join(" | "), banterLines.join(" | "));
await ph.ev(`document.querySelector(".chat-didnt-get").click()`); await Bun.sleep(600);
const reviewBadge = () => deck.ev(`(()=>{const b=document.getElementById("banter-review-badge"); return b.hidden ? "none" : b.textContent})()`);
check("a line Emma didn't get goes to the host, and stays in use", (await ph.ev(`document.querySelector(".chat-banter-note")?.textContent`)) === "Sent to the host" && (await reviewBadge()) === "1" && /1 person didn't get it/.test(await deck.ev(`document.getElementById("reported-lines").textContent`)));
await deck.ev(`[...document.querySelectorAll("#reported-lines button")].find(b=>b.textContent==="Keep").click()`); await Bun.sleep(600);
check("keeping it clears the host's list without retiring it", (await reviewBadge()) === "none" && (await deck.ev(`document.getElementById("reported-lines").hidden && document.getElementById("retired-lines").hidden`)) === true);
const emmaOnlineSeat = (jackRoom.online as any[]).find((p) => p.name === "Emma")?.seatId;
check("the room carries Emma's badges", JSON.stringify(jackRoom.badges?.[emmaOnlineSeat]) === JSON.stringify(["on-fire", "crowd-favourite"]), JSON.stringify(jackRoom.badges));
const phoneBadges = () => ph.ev(`[...document.querySelectorAll("#online-list .badge")].map(b=>b.getAttribute("aria-label")).join()`);
check("the phone shows the flame and heart by Emma's name", (await phoneBadges()) === "On fire,Crowd favourite");
await deck.ev(`document.getElementById("tab-people").click()`); await Bun.sleep(200);
check("the deck's People list shows Emma's badges", (await deck.ev(`[...document.querySelectorAll("#people-list .person-row")].find(r=>r.querySelector(".invite-row-name").firstChild.textContent==="Emma")?.querySelectorAll(".badge").length`)) === 2);
check("badges are drawn at text size", (await ph.ev(`Math.round(document.querySelector("#online-list .badge").getBoundingClientRect().height)`)) <= 20);
await deck.ev(`document.getElementById("tab-settings").click()`); await Bun.sleep(200);
await deck.ev(`document.getElementById("shout-outs-toggle").click()`); await Bun.sleep(800);
check("turning shout-outs off hides the badges", jackRoom.shoutOuts === false && (await phoneBadges()) === "");
await deck.ev(`document.getElementById("shout-outs-toggle").click()`); await Bun.sleep(800);
check("turning them back on shows them again", (await phoneBadges()) === "On fire,Crowd favourite");
await deck.ev(`document.getElementById("tab-join").click()`); await Bun.sleep(200);
// Skipping through Emma's songs emptied the queue; the co-host checks need songs from both guests.
for (const v of vids.slice(0, 2)) await E("POST", "/api/queue", { link: v });
for (const v of vids.slice(2, 4)) await K("POST", "/api/queue", { link: v });
await Bun.sleep(2000);

// --- Everyone's saved songs ----------------------------------------------------------------------
// Emma fills her queue, so her next songs are saved for later; the host reorders and removes them on the deck.
for (const v of vids.slice(4, 6)) await E("POST", "/api/queue", { link: v });
const emmaSaved = await E("POST", "/api/queue", { link: vids[6] });
await E("POST", "/api/queue", { link: vids[7] });
await Bun.sleep(1000);
check("Emma's extra songs are saved for later", emmaSaved.status === 202, `→ ${emmaSaved.status}`);
check("the deck lists everyone's saved songs, folded", (await deck.ev(`(()=>{const f=document.getElementById("everyone-saved"); return [f.hidden, f.open, document.getElementById("everyone-saved-count").textContent].join()})()`)) === "false,false,2 songs from 1 person");
await deck.ev(`document.querySelector("#everyone-saved > summary").click()`); await Bun.sleep(200);
const emmaGroup = `[...document.querySelectorAll(".everyone-saved-person")].find(g=>g.querySelector("summary span").textContent==="Emma")`;
check("each person is folded with their count", (await deck.ev(`(()=>{const g=${emmaGroup}; return g && !g.open && g.querySelector("summary .side").textContent})()`)) === "2");
await deck.ev(`${emmaGroup}.querySelector("summary").click()`); await Bun.sleep(200);
check("the host gets the same controls as Up next", (await deck.ev(`[...${emmaGroup}.querySelectorAll("button")].map(b=>b.textContent).join()`)) === "↑,↓,Now,Remove,↑,↓,Now,Remove");
const phoneSavedOrder = () => ph.ev(`[...document.querySelectorAll("#saved-tracks .track-title")].map(t=>t.title).join("|")`);
const savedBefore = (await phoneSavedOrder()).split("|");
await deck.ev(`${emmaGroup}.querySelectorAll('button[data-guest-saved-move][data-direction="up"]')[1].click()`); await Bun.sleep(1200);
check("the host's reorder reaches Emma's phone", (await phoneSavedOrder()) === [savedBefore[1], savedBefore[0]].join("|"), await phoneSavedOrder());
for (let n = 0; n < 2; n++) {
  await deck.ev(`${emmaGroup}.querySelector("button[data-guest-saved-remove]").click()`); await Bun.sleep(1200);
}
check("the section hides once nothing is saved", (await deck.ev(`document.getElementById("everyone-saved").hidden`)) === true);
check("Emma's phone drops the song and says the host removed it", (await ph.ev(`[document.getElementById("saved").hidden, document.getElementById("add-message").textContent].join("|")`)).startsWith("true|The host removed"));
const coHostTry = await E("DELETE", "/api/host/everyone-saved/anything");
check("a guest can't remove anyone's saved songs", coHostTry.status === 403, `→ ${coHostTry.status}`);
const guestMoveTry = await E("POST", "/api/host/everyone-saved/anything/move", { direction: "up" });
check("a guest can't reorder anyone's saved songs", guestMoveTry.status === 403, `→ ${guestMoveTry.status}`);

// --- Queue order ------------------------------------------------------------------------------------
// The round a song is in: how many songs its owner has ahead of it (the playing one counts).
const roundOf = (queue: any[], index: number) =>
  queue.slice(0, index).filter((t) => t.addedBy.seatId === queue[index].addedBy.seatId).length +
  (jackRoom.nowPlaying?.track.addedBy.seatId === queue[index].addedBy.seatId ? 1 : 0);
await deck.ev(`document.getElementById("tab-settings").click()`); await Bun.sleep(200);
await deck.ev(`document.querySelector('[data-queue-order="vote"]').click()`); await Bun.sleep(800);
check("the host switches the queue to votes", jackRoom.queueOrder === "vote");
const queueBeforeDialog = (jackRoom.queue as any[]).length;
await deck.ev(`document.getElementById("new-session").click()`); await Bun.sleep(300);
check("New session asks in the app's own dialog", (await deck.ev(`(()=>{const d=document.querySelector("dialog.app-dialog[open]"); return d ? [d.querySelector(".app-dialog-title").textContent, ...[...d.querySelectorAll("button")].map(b=>b.textContent)].join("|") : "none"})()`)) === "Start a new session?|Cancel|Start new session");
await deck.ev(`document.querySelector('dialog.app-dialog button[value="cancel"]').click()`); await Bun.sleep(500);
check("Cancel closes it and keeps the session", (await deck.ev(`!document.querySelector("dialog.app-dialog[open]")`)) === true && (jackRoom.queue as any[]).length === queueBeforeDialog);
check("the phone says how the queue is ordered", (await ph.ev(`document.getElementById("queue-order-chip").textContent`)) === "Votes within turns");
const jackSongs = (jackRoom.queue as any[]).filter((t) => t.addedBy.name === "Jack");
const votedId = jackSongs.at(-1).id;
await ph.ev(`document.querySelector('#tracks [data-vote="${votedId}"]').click()`); await Bun.sleep(1000);
check("Emma's vote shows as pressed on her phone", (await ph.ev(`document.querySelector('#tracks [data-vote="${votedId}"]')?.getAttribute("aria-pressed")`)) === "true");
const afterVote = jackRoom.queue as any[];
const votedAt = afterVote.findIndex((t) => t.id === votedId);
const sameRound = afterVote.map((_, i) => i).filter((i) => roundOf(afterVote, i) === roundOf(afterVote, votedAt));
check("a voted song plays first in its round", sameRound[0] === votedAt, `at ${votedAt}, round starts ${sameRound[0]}`);
const voteNote = await ph.ev(`document.getElementById("add-message").hidden ? "" : document.getElementById("add-message").textContent`);
check("the phone says when turns hold a voted song back", votedAt > 0 ? voteNote === "Counted. It can't pass songs from an earlier turn." : voteNote === "", `at ${votedAt}: "${voteNote}"`);
const toPin = (jackRoom.queue as any[]).at(-1).id;
await deck.ev(`document.querySelector('#upnext [data-move-id="${toPin}"][data-direction="up"]').click()`); await Bun.sleep(1000);
check("a song the host moves is pinned", (jackRoom.queue as any[]).find((t) => t.id === toPin)?.pinned === true);
check("the phone shows it's pinned by the host", /pinned by the host/.test(await ph.ev(`document.getElementById("tracks").textContent`)));
await deck.ev(`document.querySelector('#upnext [data-unpin="${toPin}"]').click()`); await Bun.sleep(1000);
check("Unpin lets votes sort it again", !(jackRoom.queue as any[]).some((t) => t.pinned));
check("the four queue orders fit the switch", (await deck.ev(`[...document.querySelectorAll("#queue-order .mode-option")].every(b=>b.scrollWidth<=b.clientWidth)`)) === true);
await deck.ev(`document.querySelector('[data-queue-order="top"]').click()`); await Bun.sleep(800);
check("the phone says most votes go first", jackRoom.queueOrder === "top" && (await ph.ev(`document.getElementById("queue-order-chip").textContent`)) === "Most votes first");
check("with most votes first, Emma's vote puts Jack's last song first of all", (jackRoom.queue as any[])[0]?.id === votedId, `at ${(jackRoom.queue as any[]).findIndex((t) => t.id === votedId)}`);
await deck.ev(`document.querySelector('[data-queue-order="open"]').click()`); await Bun.sleep(800);
const openSong = vids.find((v) => !(jackRoom.queue as any[]).some((t) => t.videoId === v) && jackRoom.nowPlaying?.track.videoId !== v)!;
await host("POST", "/api/host/queue", { link: openSong }); await Bun.sleep(1000);
check("first come, first served adds to the end", jackRoom.queueOrder === "open" && (jackRoom.queue as any[]).at(-1)?.videoId === openSong);
await deck.ev(`document.querySelector('[data-queue-order="fair"]').click()`); await Bun.sleep(800);
check("the host switches back to taking turns", jackRoom.queueOrder === "fair" && (await ph.ev(`document.getElementById("queue-order-chip").textContent`)) === "Taking turns");
await deck.ev(`document.getElementById("tab-join").click()`); await Bun.sleep(200);

// --- Rounds on the deck ---------------------------------------------------------------------------
const roundsOn = (page: typeof ph, list: string) => page.ev(`[...document.querySelectorAll("${list} .round-heading")].map(h=>h.textContent).join()`);
const deckRounds = await roundsOn(deck, "#upnext");
check("the deck groups Up next into the same rounds as phones", deckRounds.includes("round") && deckRounds === (await roundsOn(ph, "#tracks")), deckRounds);
await deck.ev(`document.querySelector('[data-queue-order="top"]').click()`); await Bun.sleep(500);
check("Most votes has no rounds on the deck", (await roundsOn(deck, "#upnext")) === "" && Number(await deck.ev(`document.querySelectorAll("#upnext li").length`)) > 0);
await deck.ev(`document.querySelector('[data-queue-order="fair"]').click()`); await Bun.sleep(500);

// --- Co-hosts ---------------------------------------------------------------------------------
const people = await (await host("GET", "/api/host/people")).json();
const emmaSeat = people.people.find((p: any) => p.name === "Emma").seatId;
const jackSeat = people.people.find((p: any) => p.name === "Jack").seatId;
check("guest can't use host controls before being a co-host", (await E("POST", "/api/host/control", { action: "pause" })).status === 403);
await deck.ev(`document.getElementById("tab-people").click()`); await Bun.sleep(200);
await deck.ev(`[...document.querySelectorAll("#people-list .person-row")].find(r=>r.querySelector(".invite-row-name").textContent==="Emma").querySelector('[data-action="cohost"]').click()`); await Bun.sleep(1500);
check("deck appoints Emma co-host from People", /Co-host 1/.test(await deck.ev(`document.getElementById("people-list").textContent`)));
const canSwitchColours = (page: typeof ph) => page.ev(`document.getElementById("theme-toggle")?.checkVisibility() ?? false`);
check("the host and a co-host can both switch colours", (await canSwitchColours(deck)) === true && (await canSwitchColours(ph)) === true);
check("Emma's phone shows the co-host panel", (await ph.ev(`!document.getElementById("cohost").hidden && !document.getElementById("cohost-powers").hidden`)) === true);
check("co-host phone hides guests' IPs", !(await ph.ev(`document.getElementById("people-list").textContent`)).includes("127.0.0.1"));
// Both of this computer's addresses are seated, so nobody new can ask to join: the page gets the server's message instead.
const socketsOf = async () => {
  const { result: proto } = await ph.cdp("Runtime.evaluate", { expression: "WebSocket.prototype" });
  return (await ph.cdp("Runtime.queryObjects", { prototypeObjectId: proto.objectId })).objects.objectId;
};
const showWaiting = async (waiting: { id: string; name: string }[]) => {
  const message = JSON.stringify({ type: "people", people: { ...people, waiting } });
  await ph.cdp("Runtime.callFunctionOn", { objectId: await socketsOf(), functionDeclaration: "function(data){this.find(s=>s.readyState===1).dispatchEvent(new MessageEvent('message',{data}))}", arguments: [{ value: message }] });
};
const pageShows = (selector: string) => ph.ev(`[...document.querySelectorAll(${JSON.stringify(selector)})].some(e=>e.checkVisibility())`);
await openView("turn");
check("a co-host gets no vote to skip or ask the host", (await pageShows("#cohost-play")) === true && (await pageShows("#skip-vote, #ask-host")) === false);
await openView("people");
check("a co-host has a People tab", (await pageShows("#people-list .person-row")) === true && (await pageShows("#turn, #tracks, #chat-list")) === false);
await K("POST", "/api/ask", { kind: "pause" });
await Bun.sleep(600);
check("a request puts a dot on My turn", (await hasDot("turn")) === true);
await openView("turn");
await showWaiting([{ id: "noah", name: "Noah" }]);
const waitingCard = String(await ph.ev(`document.getElementById("needs-you")?.innerText`)).replace(/\s+/g, " ");
check("one card holds everyone waiting for an answer", waitingCard === "Waiting for you Noah wants to join Let in Turn away Jack asks to pause Pause Dismiss" && (await hasDot("turn")) === false, waitingCard);
await ph.ev(`document.querySelector('#asks button[data-ask-action="dismiss"]')?.click()`); await Bun.sleep(700);
check("the card stays while someone still waits", (await pageShows("#needs-you")) === true);
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
await ph.ev(`document.getElementById("fold-queue").click()`); await Bun.sleep(200);
const stacked = await ph.ev(`(()=>{const [card,bar,song]=["needs-you","fold-queue","song-side"].map(id=>document.getElementById(id).getBoundingClientRect()); const label=document.querySelector("#fold-queue .side-fold-label").getBoundingClientRect(); return {inOrder: card.height>0 && card.bottom<=bar.top && bar.bottom<=song.top && song.bottom<=innerHeight, offCentre: Math.abs((label.top+label.bottom)-(bar.top+bar.bottom))/2}})()`);
check("a co-host who folds the queue still sees who's waiting, above it", stacked.inOrder === true, JSON.stringify(stacked));
check("the folded queue's text sits in the middle of its bar", stacked.offCentre <= 1.5, `${stacked.offCentre}px off`);
await ph.ev(`document.getElementById("fold-queue").click()`);
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await Bun.sleep(300);
await showWaiting([]);
check("the card goes once everyone has an answer", (await pageShows("#needs-you")) === false);
const controlRows = () => ph.ev(`document.querySelectorAll("#tracks .track-actions").length`);
const ownRows = await controlRows();
await ph.ev(`document.getElementById("rearrange").click()`); await Bun.sleep(200);
const during = await ph.ev(`[document.querySelectorAll("#tracks .track").length, document.querySelectorAll("#tracks .track-actions").length].join("/")`);
await ph.ev(`document.getElementById("rearrange").click()`); await Bun.sleep(200);
check("co-host queue shows controls on every song only while rearranging", during.split("/")[0] === during.split("/")[1] && (await controlRows()) === ownRows, `own ${ownRows}, rearranging ${during}`);
check("co-host's People leaves themselves out", !(await ph.ev(`[...document.querySelectorAll("#people-list .invite-row-name")].map(n=>n.textContent).join()`)).includes("Emma"));
await ph.ev(`document.getElementById("cohost-play").click()`); await Bun.sleep(2500);
check("co-host pause reaches the deck", jackRoom.nowPlaying?.status === "paused");
await ph.ev(`document.getElementById("cohost-play").click()`); await Bun.sleep(2000);
const beforeSkip = jackRoom.nowPlaying?.track.id;
await ph.ev(`document.getElementById("cohost-skip").click()`); await Bun.sleep(2000);
check("a co-host's skip moves on and says who skipped it", jackRoom.nowPlaying?.track.id !== beforeSkip && / · Skipped by co-host$/.test(await latestPlayed(deck)), await latestPlayed(deck));
check("co-host can't start a new session", (await E("POST", "/api/host/new-session")).status === 403);
check("co-host can't list personal invites", (await E("GET", "/api/host/invites")).status === 403);
check("co-host can't appoint co-hosts", (await E("POST", `/api/host/cohosts/${jackSeat}`)).status === 403);
const moveOther = await E("POST", `/api/host/queue/${jackRoom.queue.at(-1).id}/move`, { direction: "up" });
check("co-host can move anyone's song", moveOther.status === 204, `→ ${moveOther.status}`);
await openView("people");
await host("DELETE", `/api/host/cohosts/${emmaSeat}`); await Bun.sleep(800);
check("losing the role on the People tab leads back to My turn", (await shownViews()) === "turn" && (await pageShows('#room-nav [data-view="people"]')) === false, await shownViews());
check("a guest can switch colours", (await canSwitchColours(ph)) === true);
check("removing the co-host takes the panel away", (await ph.ev(`document.getElementById("cohost").hidden`)) === true);

// --- Polls ---------------------------------------------------------------------------------------
// The deck asks from its form; Emma votes and changes her vote on her phone; the deck closes it.
const phoneCounts = () => ph.ev(`[...document.querySelectorAll("#quiz-open .poll-count")].map(c=>c.textContent).join(",")`);
check("a guest can't start a poll while guest polls are off", (await K("POST", "/api/poll", { question: "Q?", options: ["a", "b"], minutes: 2 })).status === 403);
check("the phone hides the poll button from guests", (await ph.ev(`document.getElementById("poll-start").hidden`)) === true);
await openView("chat"); await openView("turn");
await deck.ev(`document.getElementById("poll-start").click()`); await Bun.sleep(300);
await deck.ev(`(()=>{const f=document.querySelectorAll(".poll-dialog input[type=text]"); f[0].value="Next hour?"; f[1].value="90s"; f[2].value="Bollywood"; f[3].value="Afrobeats"; document.querySelector(".poll-dialog form").requestSubmit();})()`); await Bun.sleep(1000);
const pollId = await deck.ev(`document.querySelector("#quiz-open button[data-poll-vote]")?.dataset.pollVote`);
check("the deck starts a poll and shows it under Quiz & polls", Boolean(pollId) && (await deck.ev(`document.getElementById("poll-start").hidden && !document.querySelector(".poll-dialog").open`)) === true);
check("the deck's chat points to the poll and its switch says one is open", (await deck.ev(`(()=>{document.getElementById("tab-chat").click(); return document.getElementById("quiz-open-badge").checkVisibility() && !document.getElementById("quiz-open").checkVisibility()})()`)) === true);
await deck.ev(`document.querySelector("#chat-list button[data-poll-open]").click()`);
check("Open in the deck's chat goes to the poll", (await deck.ev(`document.querySelector("#quiz-open .poll.is-lit")?.checkVisibility()`)) === true);
check("the open poll shows on the video", /Next hour\?.*Vote on your phone/s.test(await deck.ev(`document.getElementById("poll-screen").innerText`)));
check("a new poll puts a dot on Quiz, not Chat, and leaves the tab alone", (await hasDot("quiz")) === true && (await hasDot("chat")) === false && (await shownViews()) === "turn", await shownViews());
await openView("chat");
check("chat points to the poll in one line", (await ph.ev(`(()=>{const i=[...document.querySelectorAll("#chat-list .chat-item.is-poll")].at(-1); return i?.querySelector(".chat-text").textContent + "/" + i?.querySelectorAll(".poll-option").length})()`)) === "asked: Next hour?/0");
await ph.ev(`document.getElementById("chat-input").value="half a reply"; document.querySelector("#chat-list button[data-poll-open]")?.click()`); await Bun.sleep(300);
check("Open in chat shows the poll under Quiz and clears the dot", (await shownViews()) === "quiz-label" && (await hasDot("quiz")) === false && (await ph.ev(`document.querySelectorAll("#quiz-open .poll.is-lit .poll-option").length`)) === 3, await shownViews());
check("opening it keeps a half-typed message", (await ph.ev(`(()=>{const i=document.getElementById("chat-input"); const v=i.value; i.value=""; return v})()`)) === "half a reply");
await ph.ev(`document.querySelector('#quiz-open button[data-poll-vote][data-option="0"]').click()`); await Bun.sleep(600);
await ph.ev(`document.querySelector('#quiz-open button[data-option="0"]').focus()`);
await K("POST", `/api/poll/${pollId}/vote`, { option: 1 }); await Bun.sleep(600);
check("someone else's vote leaves keyboard focus where it was", (await ph.ev(`document.activeElement?.dataset.option + document.activeElement?.closest("#quiz-open")?.id`)) === "0quiz-open");
await ph.ev(`document.querySelector('#quiz-open button[data-option="0"]').click()`); await Bun.sleep(400);
check("votes count live on the phone", (await phoneCounts()) === "50%,50%,0%", await phoneCounts());
await ph.ev(`document.querySelector('#quiz-open button[data-poll-vote][data-option="1"]').click()`); await Bun.sleep(600);
check("changing a vote moves it, and the phone marks only Emma's own choice", (await phoneCounts()) === "0%,100%,0%" && (await ph.ev(`[...document.querySelectorAll("#quiz-open .poll-option")].map(o=>o.getAttribute("aria-pressed")).join()`)) === "false,true,false");
check("the deck's poll keeps up", (await deck.ev(`[...document.querySelectorAll("#quiz-open .poll-count")].map(c=>c.textContent).join()`)) === "0%,100%,0%");
// Copying needs a real click in a focused window, so the deck's link is read as it's handed over.
const copiedLink = (page: typeof ph) => page.ev(`(async()=>{let text=""; if(navigator.clipboard) navigator.clipboard.writeText=async(t)=>{text=t}; document.execCommand=()=>{text=document.activeElement.value; return true}; document.querySelector("button[data-poll-copy]").click(); await new Promise(r=>setTimeout(r,200)); return text})()`);
const pollLink = `${GUEST}/#poll=${pollId}`;
check("Copy link on the phone gives a link to the poll, without the session code", (await copiedLink(ph)) === pollLink);
check("Copy link on the deck uses the Wi-Fi address, not localhost", (await copiedLink(deck)) === pollLink, await copiedLink(deck));
const followLink = async (url: string) => {
  await ph.cdp("Page.navigate", { url: "about:blank" }); await Bun.sleep(300);
  await ph.cdp("Page.navigate", { url });
  // The highlight is short, so look as soon as it starts.
  for (let i = 0; i < 40 && !(await ph.ev(`Boolean(document.querySelector(".poll.is-lit"))`)); i++) await Bun.sleep(100);
  await Bun.sleep(300);
};
const litPoll = () => ph.ev(`(()=>{const c=document.querySelector(".poll.is-lit"); if(!c) return ""; const r=c.getBoundingClientRect(); return c.closest(".poll-entry").dataset.key + (r.top>=0 && r.bottom<=innerHeight ? " in view" : " off screen")})()`);
await followLink(pollLink);
check("opening a poll's link lights it up, in view", (await litPoll()) === `${pollId} in view`, await litPoll());
check("everything around the linked poll dims, and the poll doesn't", (await ph.ev(`[".masthead","#room-nav","#quiz-open .poll.is-lit"].map(s=>Number(getComputedStyle(document.querySelector(s)).opacity)<1).join()`)) === "true,true,false");
check("a poll's link opens the Quiz tab", (await shownViews()) === "quiz-label", await shownViews());
await ph.ev(`document.querySelector('#quiz-open button[data-poll-vote][data-option="1"]').click()`); await Bun.sleep(400);
check("the highlight outlasts the card being redrawn", (await litPoll()) === `${pollId} in view`);
await Bun.sleep(4500);
check("the highlight ends, and reloading won't bring it back", (await litPoll()) === "" && (await ph.ev("location.hash")) === "");
await ph.cdp("Network.deleteCookies", { name: "jt_seat", url: GUEST + "/" });
await followLink(pollLink);
check("someone who has to come back in still lands on the poll", (await litPoll()) === `${pollId} in view`, await ph.ev("location.pathname"));
await followLink(`${GUEST}/#poll=gone`);
check("a link to a cleared poll says so", (await ph.ev(`document.getElementById("quiz-status").textContent`)) === "That poll or question has been cleared.");
await deck.ev(`document.querySelector("#quiz-open button[data-poll-close]").click()`); await Bun.sleep(1000);
check("closing posts the result in chat", /Poll closed: Bollywood won \(2 votes\)\./.test(await ph.ev(`document.getElementById("chat-list").textContent`)));
check("a closed poll moves to Earlier tonight with its result", (await ph.ev(`document.querySelector("#quiz-open").childElementCount + " " + document.querySelector("#quiz-earlier-list .poll-earlier-result")?.textContent`)) === "0 Bollywood won with 100%");
await ph.ev(`document.querySelector("#quiz-earlier-list summary")?.click()`);
check("a closed poll takes no more votes", (await K("POST", `/api/poll/${pollId}/vote`, { option: 0 })).status === 409 && (await ph.ev(`[...document.querySelectorAll("#quiz-earlier-list .poll-option")].every(o=>o.disabled)`)) === true);
check("the video shows the result, and the deck can ask again", /Poll closed/.test(await deck.ev(`document.getElementById("poll-screen").innerText`)) && (await deck.ev(`document.getElementById("quiz-open").childElementCount === 0 && !document.getElementById("poll-start").hidden`)) === true);
await deck.ev(`document.getElementById("guest-polls-toggle").click()`); await Bun.sleep(800);
check("with guest polls on, the phone offers the poll button", (await ph.ev(`document.getElementById("poll-start").hidden`)) === false);
await ph.ev(`document.getElementById("poll-start").click(); document.querySelector('.poll-kinds [data-kind="question"]').click(); document.querySelectorAll(".poll-dialog input[type=radio]")[1].click()`);
check("the phone's form says which option is marked right", (await ph.ev(`[...document.querySelectorAll(".poll-right-mark span")].filter(s=>s.checkVisibility()).map(s=>s.textContent).join()`)) === "Mark right,Right,Mark right,Mark right");
await ph.ev(`document.querySelector(".poll-dialog .app-dialog-actions button[type=button]").click()`);
const guestPoll = await K("POST", "/api/poll", { question: "Pizza or momos?", options: ["Pizza", "Momos"], minutes: 2 });
check("with guest polls on, a guest can start one", guestPoll.status === 201, `→ ${guestPoll.status}`);
const guestPollId = (await guestPoll.clone().json()).poll.id;
await K("POST", `/api/poll/${guestPollId}/vote`, { option: 1 }); await Bun.sleep(400);
check("an expanded result stays expanded while others vote on the next poll", (await ph.ev(`document.querySelector("#quiz-earlier-list details")?.open`)) === true);
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
check("Quiz stays open when the screen gets wider", (await shownViews()) === "turn,up-next,quiz-label", await shownViews());
await ph.ev(`document.querySelector('#side-switch [data-view="chat"]')?.click()`);
check("a laptop's switch swaps to chat and says a poll is open", (await shownViews()) === "turn,up-next,chat-label" && (await ph.ev(`document.getElementById("quiz-open-badge").checkVisibility()`)) === true, await shownViews());
// Folding a side gives its room to the queue; what arrives behind a fold is marked, never opened by itself.
const queueWidth = () => ph.ev(`Math.round(document.querySelector(".tracklist").getBoundingClientRect().width)`);
const fold = (id: string) => ph.ev(`document.getElementById("${id}").click()`);
const foldHasNews = () => ph.ev(`document.getElementById("fold-talk").dataset.news === "true"`);
const openWidth = await queueWidth();
await fold("fold-talk"); await Bun.sleep(200);
const oneFoldedWidth = await queueWidth();
check("folding the chat side leaves the song and a wider queue", (await shownViews()) === "turn,up-next" && oneFoldedWidth > openWidth, `${openWidth} → ${oneFoldedWidth}`);
await K("POST", "/api/chat", { text: "Anyone behind the fold?" }); await Bun.sleep(500);
check("a message behind the fold marks the strip and doesn't open it", (await foldHasNews()) === true && (await shownViews()) === "turn,up-next");
await fold("fold-song"); await Bun.sleep(200);
check("the song side folds too, and the queue stays", (await shownViews()) === "up-next" && (await queueWidth()) > oneFoldedWidth);
for (const width of [1100, 1440]) {
  await ph.cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
  const clear = await ph.ev(`(()=>{const a=document.getElementById("add-form").getBoundingClientRect(); const over=[...document.querySelectorAll(".masthead > *")].filter(e=>e.checkVisibility()).some(e=>{const r=e.getBoundingClientRect(); return r.left<a.right && r.right>a.left && r.top<a.bottom && r.bottom>a.top}); return !over && document.documentElement.scrollWidth<=innerWidth})()`);
  check(`with both sides folded at ${width}px, the add box is clear of the top bar`, clear === true);
}
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
check("a tablet has no folds", (await shownViews()) === "turn,up-next,chat-label" && (await ph.ev(`document.getElementById("fold-song").checkVisibility()`)) === false, await shownViews());
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await ph.ev(`location.reload()`); await Bun.sleep(2500);
check("folded sides stay folded after a reload", (await shownViews()) === "up-next", await shownViews());
await followLink(`${GUEST}/#poll=${guestPollId}`);
check("a poll's link opens the side it's on", (await shownViews()) === "up-next,quiz-label" && (await litPoll()) === `${guestPollId} in view`, await shownViews());
await fold("fold-talk"); await K("POST", "/api/chat", { text: "And now?" }); await Bun.sleep(500);
const newsWhileFolded = await foldHasNews();
await fold("fold-talk"); await ph.ev(`document.querySelector('#side-switch [data-view="chat"]').click()`); await Bun.sleep(200);
check("opening the side and reading the chat clears the mark", newsWhileFolded === true && (await foldHasNews()) === false);
await fold("fold-song"); await Bun.sleep(200);
check("both sides open again", (await shownViews()) === "turn,up-next,chat-label" && (await queueWidth()) === openWidth, await shownViews());
// The queue folds up into a bar. Whatever is left fills the page, and the last section open can't be folded.
const widthOf = (selector: string) => ph.ev(`Math.round(document.querySelector("${selector}").getBoundingClientRect().width)`);
const hasHandle = (id: string) => ph.ev(`document.getElementById("${id}").checkVisibility()`);
const pageWidth = await widthOf(".masthead");
await fold("fold-queue"); await Bun.sleep(200);
// The columns themselves: the song's box reaches a little into the gap, for its scrollbar.
const [songColumn = 0, talkColumn = 0, ...otherColumns]: number[] = await ph.ev(`getComputedStyle(document.querySelector(".room")).gridTemplateColumns.split(" ").map(parseFloat)`);
check("folding the queue leaves song and chat sharing the width", (await shownViews()) === "turn,chat-label" && otherColumns.length === 0 && Math.abs(songColumn - talkColumn) <= 1 && songColumn + talkColumn > pageWidth - 40, `${songColumn} + ${talkColumn} of ${pageWidth}`);
check("the folded queue says how much is in it and what's next", (await ph.ev(`(()=>{const text=document.getElementById("fold-queue-summary").textContent, title=document.querySelector("#tracks .track-title").textContent.trim(); return text.startsWith("${jackRoom.queue.length} track") && text.endsWith("Next: " + title)})()`)) === true, await ph.ev(`document.getElementById("fold-queue-summary").innerText`));
check("the song's and chat's handles don't overlap", (await ph.ev(`(()=>{const [a,b]=["fold-song","fold-talk"].map(id=>document.getElementById(id).getBoundingClientRect()); return a.bottom<=b.top})()`)) === true);
await fold("fold-talk"); await Bun.sleep(200);
check("the song alone fills the width, and can't be folded", (await shownViews()) === "turn" && (await widthOf(".deck")) > pageWidth - 100 && (await hasHandle("fold-song")) === false, `${await widthOf(".deck")} of ${pageWidth}`);
await fold("fold-talk"); await fold("fold-song"); await Bun.sleep(200);
check("the chat alone fills the width, and can't be folded", (await shownViews()) === "chat-label" && (await widthOf(".side-panel")) > pageWidth - 100 && (await hasHandle("fold-talk")) === false, `${await widthOf(".side-panel")} of ${pageWidth}`);
await ph.ev(`localStorage.setItem("jammingtunes.talkFolded","true"); location.reload()`); await Bun.sleep(2500);
check("if all three were saved as folded, the queue opens", (await shownViews()) === "up-next" && (await hasHandle("fold-queue")) === false, await shownViews());
await fold("fold-talk"); await fold("fold-song"); await Bun.sleep(200);
check("all three sections open again, each with its handle", (await shownViews()) === "turn,up-next,chat-label" && (await queueWidth()) === openWidth && (await hasHandle("fold-queue")) === true, await shownViews());
// With the shared QR off there's no Invite button beside it, and the add box sits over the middle of the bar.
const switchOnTop = () => ph.ev(`(()=>{scrollTo(0,0); const b=document.getElementById("theme-toggle"), r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2))})()`);
const withInvite = await switchOnTop();
await deck.ev(`document.getElementById("qr-toggle").click()`); await Bun.sleep(600);
check("a guest on a laptop can reach the colour switch with and without Invite", withInvite === true && (await ph.ev(`document.getElementById("invite-open").hidden`)) === true && (await switchOnTop()) === true);
await deck.ev(`document.getElementById("qr-toggle").click()`); await Bun.sleep(600);
await ph.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await openView("quiz"); await Bun.sleep(300);
await host("POST", `/api/host/poll/${(await guestPoll.json()).poll.id}/close`);
await deck.ev(`document.getElementById("guest-polls-toggle").click()`); await Bun.sleep(400);

// --- Questions -----------------------------------------------------------------------------------
await deck.ev(`(()=>{document.getElementById("poll-start").click(); document.querySelector('.poll-kinds [data-kind="question"]').click(); const f=document.querySelectorAll(".poll-dialog input[type=text]"); f[0].value="Who recorded Thriller?"; f[1].value="Prince"; f[3].value="Michael Jackson"; f[5].value="Released in 1982."; document.querySelector(".poll-dialog form").requestSubmit();})()`); await Bun.sleep(400);
check("a question needs its right option marked", (await deck.ev(`document.querySelector(".poll-dialog .add-message").textContent`)) === "Mark which option is right.");
// Option 2 is left blank, so the right one is the form's third but the question's second.
await deck.ev(`(()=>{document.querySelectorAll(".poll-dialog input[type=radio]")[2].click(); document.querySelector(".poll-dialog form").requestSubmit();})()`); await Bun.sleep(1000);
const quizCard = (page: typeof ph, where = "#quiz-open") => page.ev(`document.querySelector(${JSON.stringify(where)} + " .poll.is-question")?.innerText ?? ""`);
check("the question reaches the phone with lettered options", /A\s+Prince[\s\S]*B\s+Michael Jackson/.test(await quizCard(ph)));
check("whoever asked can't answer it", /You asked this/.test(await quizCard(deck, "#quiz-open")) && (await deck.ev(`[...document.querySelectorAll("#quiz-open .poll-option")].every(o=>o.disabled)`)) === true);
await ph.ev(`document.querySelector('#quiz-open .is-question button[data-option="0"]').click()`); await Bun.sleep(600);
check("a wrong answer shows the right one and why", /Not quite, it's B\. Michael Jackson\s+Released in 1982\./.test(await quizCard(ph)));
check("the answer is final", (await ph.ev(`[...document.querySelectorAll("#quiz-open .is-question .poll-option")].every(o=>o.disabled)`)) === true);
const quizId = await ph.ev(`document.querySelector("#quiz-open .is-question button[data-poll-vote]").dataset.pollVote`);
check("the video shows only how many answered while it's open", (await deck.ev(`document.getElementById("poll-screen").innerText.includes("1 answered") && !document.querySelector("#poll-screen .is-right, #poll-screen .poll-screen-count")`)) === true);
await K("POST", `/api/poll/${quizId}/vote`, { option: 1 }); await Bun.sleep(300);
await deck.ev(`document.querySelector("#quiz-open button[data-poll-close]").click()`); await Bun.sleep(1000);
check("closing shows the answer on the video", (await deck.ev(`document.querySelector("#poll-screen .is-right")?.innerText.replace(/\\s+/g, " ")`)) === "B. Michael Jackson 1");
check("closing says in chat how many got it right", /the answer to “Who recorded Thriller\?” is Michael Jackson\. 1 of 2 got it right\./.test(await ph.ev(`document.getElementById("chat-list").textContent`)));

const guestQuiz = await (async () => {
  await deck.ev(`document.getElementById("guest-polls-toggle").click()`); await Bun.sleep(400);
  const started = await K("POST", "/api/poll", { question: "Largest planet?", options: ["Mars", "Jupiter"], minutes: 2, answer: { option: 1, explanation: "By far." } });
  await deck.ev(`document.getElementById("guest-polls-toggle").click()`); await Bun.sleep(400);
  return (await started.json()).poll.id;
})();
await deck.ev(`document.querySelector('#quiz-open button[data-option="0"]').click()`); await Bun.sleep(600);
const deckAfterAnswer = await quizCard(deck, "#quiz-open");
check("the host's own answer doesn't give a guest's question away on the deck", /Answered\. The result shows here when it closes\./.test(deckAfterAnswer) && !/By far|Not quite/.test(deckAfterAnswer) && (await deck.ev(`document.querySelector("#quiz-open .is-right, #quiz-open .is-wrong")`)) === null, deckAfterAnswer.replace(/\s+/g, " "));
await deck.cdp("Page.reload"); await Bun.sleep(2500);
check("an open question stays behind the start screen after a reload", (await deck.ev(`(()=>{const p=document.getElementById("poll-screen"); if(p.hidden) return "hidden"; p.style.pointerEvents="auto"; const r=p.getBoundingClientRect(); const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); p.style.pointerEvents=""; return String(Boolean(top?.closest("#start")))})()`)) === "true");
await deck.ev(`document.getElementById("start-button").click()`); await Bun.sleep(3000);
await host("POST", `/api/host/poll/${guestQuiz}/close`); await Bun.sleep(600);

// --- Quiz ----------------------------------------------------------------------------------------
// Written in the deck's form, one question at a time; Emma plays on her phone and Jack over HTTP.
const formState = () => deck.ev(`document.querySelector(".quiz-form-step span").textContent + " / " + document.querySelector(".poll-dialog input[type=text]").value`);
const writeQuestion = (text: string, a: string, b: string, right: number) => deck.ev(`(()=>{const f=document.querySelectorAll(".poll-dialog input[type=text]"); f[0].value=${JSON.stringify(text)}; f[1].value=${JSON.stringify(a)}; f[2].value=${JSON.stringify(b)}; document.querySelectorAll(".poll-dialog input[type=radio]")[${right}].click()})()`);
const formButton = (text: string) => deck.ev(`[...document.querySelectorAll(".poll-dialog button")].find(b=>b.textContent===${JSON.stringify(text)}&&!b.closest("[hidden]")).click()`);
await deck.ev(`document.getElementById("poll-start").click(); document.querySelector('.poll-kinds [data-kind="quiz"]').click()`);
await writeQuestion("Who sang Waterloo?", "ABBA", "Queen", 0);
await formButton("Start quiz"); await Bun.sleep(300);
check("a quiz needs at least two questions", /at least 2 questions/.test(await deck.ev(`document.querySelector(".poll-dialog .add-message").textContent`)));
await formButton("Add another question"); await writeQuestion("Who sang Halo?", "Adele", "Beyoncé", 1);
await formButton("Back");
check("going back keeps what was written", (await formState()) === "Question 1 of 2 / Who sang Waterloo?", await formState());
await deck.ev(`document.querySelectorAll(".poll-dialog select")[3].value="10"`);
await formButton("Start quiz"); await Bun.sleep(600);
const quizPhase = () => ph.ev(`document.querySelector("#quiz-open .quiz-card")?.innerText.replace(/\\s+/g," ") ?? ""`);
check("the phone and the video count down to the quiz", /Starts in \d/.test(await quizPhase()) && /Starts in \d/.test(await deck.ev(`document.getElementById("poll-screen").innerText`)), await quizPhase());
check("nothing else can be asked during a quiz", (await host("POST", "/api/host/poll", { question: "Q?", options: ["a", "b"], minutes: 2 })).status === 409);
const waitFor = async (page: typeof ph, expression: string, seconds = 20) => { for (let i = 0; i < seconds * 5; i++) { if (await page.ev(expression)) return true; await Bun.sleep(200); } return false; };
await waitFor(ph, `document.querySelector("#quiz-open .quiz-card .poll-option:enabled") !== null`);
const runningQuiz = await ph.ev(`document.querySelector("#quiz-open button[data-poll-vote]").dataset.pollVote`);
await ph.ev(`document.querySelector('#quiz-open button[data-option="0"]').click()`); await Bun.sleep(400);
check("an answer isn't marked right or wrong before time is up", (await ph.ev(`document.querySelector("#quiz-open .is-right, #quiz-open .is-wrong")`)) === null && /You'll see if it's right when time's up/.test(await quizPhase()), await quizPhase());
await K("POST", `/api/poll/${runningQuiz}/vote`, { option: 1, question: 0 });
check("everyone sees the answer at once, with the points", (await waitFor(ph, `document.querySelector("#quiz-open .is-right") !== null`)) && /You have 1 point/.test(await quizPhase()) && (await deck.ev(`document.querySelector("#poll-screen .is-right")?.innerText.includes("ABBA")`)) === true, await quizPhase());
check("a late answer doesn't count for the next question", (await K("POST", `/api/poll/${runningQuiz}/vote`, { option: 0, question: 0 })).status === 409);
await waitFor(ph, `document.querySelector('#quiz-open button[data-question="1"]:enabled') !== null`);
await ph.ev(`document.querySelector('#quiz-open button[data-option="1"]').click()`);
await K("POST", `/api/poll/${runningQuiz}/vote`, { option: 1, question: 1 });
check("the quiz ends with the standings open on the phone", (await waitFor(ph, `document.querySelector("#quiz-earlier-list .quiz-standings")?.checkVisibility() ?? false`)) && (await ph.ev(`[...document.querySelectorAll("#quiz-earlier-list .quiz-standing")].map(r=>r.innerText.replace(/\\s+/g," ")).join()`)) === "1 You 2,2 Jack 1", await ph.ev(`document.getElementById("quiz-earlier-list").innerText.slice(0,200)`));
check("the video and chat say who won", /Emma wins with 2 of 2/.test(await deck.ev(`document.getElementById("poll-screen").innerText`)) && /Quiz finished: Emma won with 2 of 2\./.test(await ph.ev(`document.getElementById("chat-list").textContent`)));

// --- Open quiz -----------------------------------------------------------------------------------
await deck.ev(`document.getElementById("poll-start").click(); document.querySelector('.poll-kinds [data-kind="quiz"]').click()`);
await writeQuestion("Who sang Waterloo?", "ABBA", "Queen", 0);
await formButton("Add another question"); await writeQuestion("Who sang Halo?", "Adele", "Beyoncé", 1);
check("choosing an open quiz suggests 15 seconds a question", (await deck.ev(`(()=>{const [, , timing, seconds]=document.querySelectorAll(".poll-dialog select"); timing.value="60"; timing.dispatchEvent(new Event("change")); return seconds.value})()`)) === "15");
await formButton("Start quiz"); await Bun.sleep(600);
const openQuizId = await ph.ev(`document.querySelector("#quiz-open button[data-poll-next]")?.dataset.pollNext`);
check("an open quiz waits for each person to start it", Boolean(openQuizId) && /Closes in 1 h/.test(await quizPhase()) && !/Waterloo/.test(await quizPhase()), await quizPhase());
check("its link and chat line say how long it's open", /started a quiz, 2 questions, open for 1 hour/.test(await ph.ev(`document.getElementById("chat-list").textContent`)));
await ph.ev(`document.querySelector("#quiz-open button[data-poll-next]").click()`); await Bun.sleep(500);
check("starting shows the first question on that phone only", /Waterloo/.test(await quizPhase()) && /1\d seconds left/.test(await quizPhase()) && !/Waterloo/.test(await deck.ev(`document.getElementById("poll-screen").innerText + document.getElementById("quiz-open").innerText`)), await quizPhase());
await ph.ev(`document.querySelector('#quiz-open button[data-option="0"]').click()`); await Bun.sleep(500);
check("an answer isn't marked, and the next question is announced without a button", /Answered.*Next question coming up/.test(await quizPhase()) && (await ph.ev(`document.querySelector("#quiz-open .is-right, #quiz-open .is-wrong")`)) === null && !/Halo/.test(await quizPhase()) && (await ph.ev(`document.querySelector("#quiz-open button[data-poll-next]")`)) === null, await quizPhase());
check("the next question opens by itself", await waitFor(ph, `/Halo/.test(document.getElementById("quiz-open").innerText)`, 5), await quizPhase());
// Long enough that a clock restarted by the reload would show clearly more.
await Bun.sleep(3400);
await ph.cdp("Page.reload"); await Bun.sleep(2500); await openView("quiz");
check("reloading doesn't restart the question's clock", /Halo/.test(await quizPhase()) && /(^|\D)(\d|10) seconds left/.test(await quizPhase()), await quizPhase());
await ph.ev(`document.querySelector('#quiz-open button[data-option="1"]').click()`); await Bun.sleep(500);
check("finishing shows the score but not the answers", /You got 2 of 2/.test(await quizPhase()) && (await ph.ev(`document.querySelector("#quiz-open .is-right")`)) === null, await quizPhase());
check("nobody gets a second try", (await K("POST", `/api/poll/${openQuizId}/next`, { question: 1 })).status === 409);
await deck.ev(`document.getElementById("poll-start").checkVisibility() || document.getElementById("tab-quiz").click()`);
const alongside = await host("POST", "/api/host/poll", { question: "Next up?", options: ["Pop", "Rock"], minutes: 2 });
await Bun.sleep(500);
check("a poll can run alongside an open quiz, and takes the video", alongside.status === 201 && /Next up\?/.test(await deck.ev(`document.getElementById("poll-screen").innerText`)));
await host("POST", `/api/host/poll/${(await alongside.json()).poll.id}/close`);
check("then the video goes back to a small card with how many have finished", await waitFor(deck, `document.querySelector("#poll-screen.is-small")?.innerText.includes("1 finished") ?? false`), await deck.ev(`document.getElementById("poll-screen").innerText`));
await host("POST", `/api/host/poll/${openQuizId}/close`); await Bun.sleep(600);
check("closing it shows who won, and the answers", /Emma wins with 2 of 2/.test(await deck.ev(`document.getElementById("poll-screen").innerText`)) && (await ph.ev(`document.querySelectorAll("#quiz-earlier-list .quiz-review .is-right").length`)) === 2);

await deck.ev(`document.getElementById("poll-start").click()`);
const startFrom = `document.querySelector(".poll-dialog select")`;
check("a quiz can be played again, and is listed once", (await deck.ev(`[${startFrom}.checkVisibility(), ...[...${startFrom}.options].map(o=>o.text)].join()`)) === "true,A new quiz,Who sang Waterloo? (2 questions)", await deck.ev(`${startFrom}.innerText`));
await deck.ev(`${startFrom}.value="0"; ${startFrom}.dispatchEvent(new Event("change"))`);
check("picking it fills in its questions and right answers", (await formState()) === "Question 1 of 2 / Who sang Waterloo?" && (await deck.ev(`document.querySelector(".poll-dialog input[type=radio]").checked`)) === true, await formState());
await deck.ev(`${startFrom}.value=""; ${startFrom}.dispatchEvent(new Event("change"))`);
check("going back to a new quiz clears them", (await formState()) === "Question 1 of 1 / ", await formState());
await formButton("Cancel");

// --- TV mode and tabs --------------------------------------------------------------------------
await deck.ev(`document.getElementById("tv-toggle").click()`); await Bun.sleep(400);
check("TV mode hides the host controls", (await deck.ev(`[".sidebar",".controls",".chat-panel"].every(s=>!document.querySelector(s).checkVisibility())`)) === true);
const tvFits = () => deck.ev(`(()=>{const box=(s)=>document.querySelector(s).getBoundingClientRect(); const on=(r)=>r.width>0&&r.top>=0&&r.left>=0&&r.bottom<=innerHeight&&r.right<=innerWidth; const qr=box("#tv-join-qr"), video=box(".screen"); return [on(box("#now-title"))&&"title", on(qr)&&"code", (qr.left>=video.right||qr.top>=video.bottom)&&"clear of the video", document.documentElement.scrollHeight<=innerHeight&&"no scrolling"].filter(Boolean).join()})()`);
const tvSizes: string[] = [];
for (const [width, height] of [[1280, 720], [1920, 1080], [3840, 2160]]) {
  await deck.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
  tvSizes.push(await tvFits());
}
await deck.cdp("Emulation.clearDeviceMetricsOverride"); await Bun.sleep(300);
check("TV mode fits the title and join code on one screen at 720p, 1080p and 4K", tvSizes.every((fit) => fit === "title,code,clear of the video,no scrolling"), tvSizes.join(" | "));
check("TV mode shows the join code", (await deck.ev(`document.getElementById("tv-join").checkVisibility() && /\\d{3} \\d{3}/.test(document.getElementById("tv-join-code").textContent)`)) === true);
await deck.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await Bun.sleep(300);
check("Escape leaves TV mode", (await deck.ev(`document.body.dataset.tv`)) === "false");
check("deck remembers the open tab", (await deck.ev(`localStorage.getItem("jammingtunes.deck-tab")`)) === "tab-people");

// --- Remembered devices ------------------------------------------------------------------------
const deckCode = () => deck.ev(`document.getElementById("join-code").textContent`);
const oldCode = await deckCode();
await host("POST", "/api/host/new-session"); await Bun.sleep(4500);
const newCode = await deckCode();
check("a new session started elsewhere shows its code on the deck", /^\d{3} \d{3}$/.test(newCode) && newCode !== oldCode, `${oldCode} → ${newCode}`);
check("after a new session, Emma's phone is back in without a code", (await ph.ev(`location.pathname + " " + (document.getElementById("guest-name")?.textContent ?? "")`)) === "/room.html Emma");
await host("POST", `/api/host/people/${(await (await host("GET", "/api/host/people")).json()).people.find((p: any) => p.name === "Emma").seatId}/kick`);
await Bun.sleep(2500);
check("a kicked guest lands on the join page", (await ph.ev(`location.pathname`)) === "/");
const again = await fetch(GUEST + "/api/rejoin", { method: "POST", headers: { cookie: `jt_device=${emmaDevice}` } });
check("a kicked guest's device is forgotten", again.status === 404);

// --- Personal invite links join by themselves -------------------------------------------------
// The phone, wiped of cookies, stands in for a new phone opening the link.
const fresh = ph;
await fresh.cdp("Network.clearBrowserCookies");
const inviteFor = async (name: string) => (await (await host("POST", "/api/host/invites", { name })).json()).invite ?? {};
const sam = await inviteFor("Sam");
await fresh.cdp("Page.navigate", { url: "about:blank" }); await Bun.sleep(300);
await fresh.cdp("Page.navigate", { url: sam.link }); await Bun.sleep(2500);
check("a personal invite link joins without tapping Join", (await fresh.ev(`location.pathname + " " + (document.getElementById("guest-name")?.textContent ?? "")`)) === "/room.html Sam");
const leo = await inviteFor("Leo");
await fresh.cdp("Page.navigate", { url: "about:blank" }); await Bun.sleep(300);
await fresh.cdp("Page.navigate", { url: leo.link }); await Bun.sleep(2500);
check("a phone already seated asks before switching to another invite", (await fresh.ev(`location.pathname + " " + /switch to Leo/.test(document.querySelector(".lede").textContent)`)) === "/ true");
const joinButton = () => fresh.ev(`document.querySelector(".submit").textContent + ", " + (document.getElementById("approval-note").checkVisibility() ? "host approves" : "no approval")`);
check("someone joining can switch colours", (await canSwitchColours(fresh)) === true);
check("a personal invite says Join, with no mention of approval", (await joinButton()) === "Join, no approval", await joinButton());
// Overnight the seat cookie expires but the remembered device stays; rescanning the room's QR rejoins.
await fresh.cdp("Network.deleteCookies", { name: "jt_seat", url: GUEST + "/" });
await fresh.cdp("Page.navigate", { url: "about:blank" }); await Bun.sleep(300);
await fresh.cdp("Page.navigate", { url: `${GUEST}/#code=${CODE}` }); await Bun.sleep(2500);
check("rescanning the room QR after the seat expired rejoins without the code", (await fresh.ev(`location.pathname + " " + (document.getElementById("guest-name")?.textContent ?? "")`)) === "/room.html Sam");
await fresh.cdp("Page.bringToFront");
await fresh.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }); await Bun.sleep(300);
const colourMode = () => fresh.ev(`document.documentElement.dataset.theme + " " + getComputedStyle(document.body).backgroundColor + " " + document.getElementById("theme-toggle").shadowRoot.querySelector("button").getAttribute("aria-checked")`);
const pressSwitch = `document.getElementById("theme-toggle").shadowRoot.querySelector("button").click()`;
const LIGHT = "light rgb(243, 238, 228) false", DARK = "dark rgb(23, 20, 16) true";
check("a page starts in the device's own colours", (await colourMode()) === LIGHT, await colourMode());
await fresh.ev(pressSwitch); await Bun.sleep(1500);
check("the switch turns the page dark and cleans up its effect", (await colourMode()) === DARK && (await fresh.ev(`document.querySelectorAll("manhole-stage, .manhole-solid").length + document.getAnimations().filter(a => a.effect?.pseudoElement?.includes("view-transition")).length`)) === 0, await colourMode());
await fresh.cdp("Page.reload"); await Bun.sleep(2000);
check("the chosen mode is remembered", (await colourMode()) === DARK, await colourMode());
await fresh.ev(`${pressSwitch}; ${pressSwitch}`); await Bun.sleep(1500);
check("a second tap turns the effect round, back to where it was", (await colourMode()) === DARK, await colourMode());
await fresh.ev(pressSwitch); await Bun.sleep(1500);
check("one more tap goes back to light", (await colourMode()) === LIGHT, await colourMode());
// A real tap, since during the effect it lands on the page's root rather than the switch. The effect is held still, so only the tap can end it.
const tapPage = async () => { for (const type of ["mousePressed", "mouseReleased"]) await fresh.cdp("Input.dispatchMouseEvent", { type, x: 200, y: 600, button: "left", clickCount: 1 }); };
const holdEffect = () => fresh.ev(`[...document.getAnimations(), ...(document.querySelector("manhole-stage")?.shadowRoot.getAnimations() ?? [])].filter(a => a.effect.getTiming().duration === 1100).map(a => a.pause()).length`);
await fresh.ev(pressSwitch); await Bun.sleep(300);
const held = await holdEffect(); await Bun.sleep(1500);
const stillRunning = await fresh.ev(`document.querySelectorAll("manhole-stage").length`);
await tapPage(); await Bun.sleep(300);
check("a tap during the effect skips to the end", held > 0 && stillRunning === 1 && (await colourMode()) === DARK && (await fresh.ev(`document.querySelectorAll("manhole-stage").length`)) === 0, `${held} ${stillRunning} ${await colourMode()}`);
await fresh.ev(pressSwitch); await Bun.sleep(1500);
await fresh.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] }); await Bun.sleep(300);
check("back on the device's mode, the page follows the device", (await colourMode()) === DARK, await colourMode());
await fresh.ev(pressSwitch);
check("with reduced motion the switch is instant", (await colourMode()) === LIGHT, await colourMode());
await fresh.ev(pressSwitch);
await fresh.ev(`document.startViewTransition = undefined`);
await fresh.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] }); await Bun.sleep(300);
await fresh.ev(pressSwitch); await Bun.sleep(1500);
check("a browser without view transitions still switches", (await colourMode()) === LIGHT && (await fresh.ev(`document.querySelectorAll("manhole-stage, .manhole-solid").length`)) === 0, await colourMode());
const ana = await inviteFor("Ana");
await host("DELETE", `/api/host/invites/${ana.accessCode}`);
// Already on the join page, so following the link only changes the #part.
await fresh.cdp("Network.clearBrowserCookies");
await fresh.cdp("Page.navigate", { url: GUEST + "/" }); await Bun.sleep(1500);
check("joining asks for a code first, and says the host approves", (await joinButton()) === "Continue, host approves" && !(await fresh.ev(`document.getElementById("name").checkVisibility()`)), await joinButton());
await fresh.cdp("Page.navigate", { url: ana.link }); await Bun.sleep(2500);
const revokedState = await fresh.ev(`location.pathname + " | " + document.getElementById("form-error").textContent`);
check("a revoked invite link stays on the form with the reason", revokedState.startsWith("/ | ") && /code/i.test(revokedState), revokedState);
await fresh.cdp("Page.navigate", { url: GUEST + "/?fresh" }); await Bun.sleep(1500);
const typeCode = (value: string) => fresh.ev(`(()=>{const digits=document.querySelectorAll("#code .digit"); [...${JSON.stringify(value)}].forEach((d,i)=>{digits[i].value=d; digits[i].dispatchEvent(new Event("input",{bubbles:true}))})})()`);
const sharedCode = await deck.ev(`document.getElementById("join-code").textContent.replace(" ","")`);
// This computer already has a seat, which the shared code would hand straight back.
const seatedHere = (await (await host("GET", "/api/host/people")).json()).people.find((p: { ip: string }) => p.ip === LAN);
if (seatedHere) await host("POST", `/api/host/people/${seatedHere.seatId}/kick`);
await typeCode(sharedCode); await Bun.sleep(700);
check("the shared code then asks for a name", (await joinButton()) === "Ask to join, host approves" && (await fresh.ev(`document.getElementById("name").checkVisibility()`)) === true, `${await joinButton()} | ${await fresh.ev(`document.getElementById("form-error").textContent`)}`);

// --- Hosting from another device ------------------------------------------------------------------
const olivia = await inviteFor("Olivia");
const blockedNotice = () => fresh.ev(`document.getElementById("blocked").checkVisibility() && document.getElementById("blocked-title").textContent`);
await fresh.cdp("Page.navigate", { url: GUEST + "/host" }); await Bun.sleep(1500);
check("the host deck needs a seat first", (await blockedNotice()) === "Join the room first.", await blockedNotice());
await fresh.ev(`document.getElementById("blocked-action").click()`); await Bun.sleep(1200);
await typeCode(olivia.accessCode); await Bun.sleep(2000);
check("a personal code goes straight in without a name", (await fresh.ev(`location.pathname + " " + document.getElementById("guest-name")?.textContent`)) === "/room.html Olivia");
await fresh.cdp("Page.navigate", { url: GUEST + "/host" }); await Bun.sleep(1500);
check("a guest who isn't a host can't open the deck", (await blockedNotice()) === "You're not a host yet.", await blockedNotice());
await fresh.ev(`document.getElementById("blocked-action").click()`); await Bun.sleep(1500);
const hostLinkShows = () => fresh.ev(`document.getElementById("host-link").checkVisibility()`);
const linkBefore = await hostLinkShows();
await deck.ev(`document.querySelector('[aria-label="Make host Olivia"]').click()`); await Bun.sleep(800);
check("Make host puts a link to the deck on their room page", linkBefore === false && (await hostLinkShows()) === true);
await fresh.ev(`document.getElementById("host-link").click()`); await Bun.sleep(2000);
const remoteDeck = await fresh.ev(`[document.getElementById("blocked").hidden, document.getElementById("acting-hosts").textContent, document.querySelector(".yt-frame").checkVisibility(), typeof window.YT].join()`);
check("it opens the deck there, without a second player", remoteDeck === "true,You're acting as hostMy room page,false,undefined", remoteDeck);
check("the host's deck says who is acting as host", (await deck.ev(`document.getElementById("acting-hosts").textContent`)) === "Olivia is acting as hostEnd");
await fresh.ev(`document.getElementById("shout-outs-toggle").click()`); await Bun.sleep(500);
const shoutOutsOn = (page: typeof ph) => page.ev(`document.getElementById("shout-outs-toggle").getAttribute("aria-checked")`);
check("a setting changed there changes on the host's deck", (await shoutOutsOn(fresh)) === (await shoutOutsOn(deck)) && (await shoutOutsOn(deck)) === "false", `${await shoutOutsOn(fresh)} ${await shoutOutsOn(deck)}`);
await fresh.ev(`(()=>{const v=document.getElementById("volume"); v.value="35"; v.dispatchEvent(new Event("change"))})()`); await Bun.sleep(800);
check("the volume there moves the host's", (await deck.ev(`document.getElementById("volume").value`)) === "35", await deck.ev(`document.getElementById("volume").value`));
await fresh.cdp("Page.navigate", { url: GUEST + "/room.html" }); await Bun.sleep(1200);
check("closing their deck clears the notice, and they're still a host", (await deck.ev(`document.getElementById("acting-hosts").hidden`)) === true && (await hostLinkShows()) === true);
await fresh.cdp("Page.navigate", { url: GUEST + "/host" }); await Bun.sleep(2000);
// Chrome holds back a dialog's close event while its tab is hidden, so the answer would never arrive.
await deck.cdp("Page.bringToFront");
await deck.ev(`document.querySelector("#acting-hosts button").click()`); await Bun.sleep(400);
await deck.ev(`[...document.querySelectorAll("dialog[open] button")].find(b=>b.textContent==="Remove as host").click()`); await Bun.sleep(800);
check("the host can end it", (await blockedNotice()) === "You're no longer a host." && (await deck.ev(`document.getElementById("acting-hosts").hidden`)) === true, await blockedNotice());

// --- The message shown when a song can't play here ------------------------------------------------
await deck.ev(`document.getElementById("idle-card").hidden = true; document.getElementById("handoff-card").hidden = false`);
const cutOffAt: string[] = [];
for (const [width, height] of [[1280, 640], [980, 600], [390, 844]] as const) {
  await deck.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }); await Bun.sleep(300);
  const fits = await deck.ev(`(()=>{const card=document.getElementById("handoff-card"), box=document.querySelector(".screen").getBoundingClientRect(); return card.checkVisibility() && [...card.children].every(el=>{const r=el.getBoundingClientRect(); return r.top>=box.top && r.bottom<=box.bottom && r.right<=box.right})})()`);
  if (fits !== true) cutOffAt.push(`${width}x${height}`);
}
check("the message for a song that can't play here fits smaller windows", cutOffAt.length === 0, cutOffAt.join(", "));
await deck.ev(`document.getElementById("handoff-card").hidden = true`);
await deck.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

// --- Playlists and albums --------------------------------------------------------------------------
await host("POST", "/api/host/new-session"); await Bun.sleep(4500);
await ph.cdp("Page.navigate", { url: `${GUEST}/` }); await Bun.sleep(3500);
type Page = typeof ph;
const album = "https://www.youtube.com/playlist?list=OLAK5uy_l1m0thk3g31NmIIz_vMIbWtyv7eZixlH0";
const rows = (page: Page) => page.ev(`[...document.querySelectorAll("#link-results .search-result")].map(r=>r.querySelector(".search-meta").textContent+" > "+r.querySelector(".search-action").textContent).join(" | ")`);
const pasteLink = async (page: Page, link: string) => {
  await page.ev(`(()=>{const i=document.getElementById("link"); i.focus(); i.value=${JSON.stringify(link)}; i.dispatchEvent(new Event("input"));})()`);
  for (let i = 0; i < 40 && !(await rows(page)); i++) await Bun.sleep(250);
  return rows(page);
};
const submitLink = async (page: Page) => { await page.ev(`document.getElementById("add-form").requestSubmit()`); await Bun.sleep(1500); };
const addNote = (page: Page) => page.ev(`document.getElementById("add-message").textContent`);

const albumRow = await pasteLink(ph, album);
check("a guest pasting an album sees how many songs it adds", albumRow === "Playlist · 50 songs > Add 50 songs", albumRow);
await submitLink(ph);
const emmaLists = await ph.ev(`document.querySelectorAll("#tracks .track").length + " queued, " + document.querySelectorAll("#saved-tracks > li").length + " saved"`);
check("the album fills the guest's own places, and the rest is saved for later", /^Added 50 songs/.test(await addNote(ph)) && /^4 queued, 4[56] saved$/.test(emmaLists), `${emmaLists}: ${await addNote(ph)}`);

const bothRows = await pasteLink(deck, `https://www.youtube.com/watch?v=${vids[0]}&list=RD${vids[0]}`);
check("a song link with a mix offers the song first, then the mix", /^Just this song > Add \| Playlist · \d+ songs > Add \d+ songs$/.test(bothRows), bothRows);
await submitLink(deck); await Bun.sleep(1500);
check("Enter on it adds only the song", /^Added “.*Bohemian Rhapsody/.test(await addNote(deck)), await addNote(deck));
await pasteLink(deck, `https://www.youtube.com/watch?v=${vids[0]}&list=RD${vids[0]}`);
await deck.ev(`document.querySelector("#link-results .search-result:last-child").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))`); await Bun.sleep(1500);
check("the host can add the whole mix", /^Added \d+ songs from “Mix/.test(await addNote(deck)) && (await deck.ev(`document.querySelectorAll("#deck-saved-list > li").length`)) > 10, await addNote(deck));
const mixAgain = await pasteLink(deck, `https://www.youtube.com/watch?v=${vids[0]}&list=RD${vids[0]}`);
await deck.ev(`document.getElementById("add-form").requestSubmit()`); await Bun.sleep(200);
check("a mix already added says so, and Enter explains why nothing happens", mixAgain === "Just this song > In queue | Playlist · 25 songs > All added" && /Already playing or in Up next/.test(await deck.ev(`document.querySelector("#link-results .search-note")?.textContent ?? ""`)), mixAgain);
await deck.ev(`(()=>{const i=document.getElementById("link"); i.value="abba dancing queen"; i.dispatchEvent(new Event("input"));})()`);
for (let i = 0; i < 40 && !(await rows(deck)); i++) await Bun.sleep(250);
const beforeEnter = await addNote(deck);
await deck.ev(`(()=>{const i=document.getElementById("link"); i.value=${JSON.stringify(album)}; i.dispatchEvent(new Event("input")); document.getElementById("add-form").requestSubmit();})()`); await Bun.sleep(1500);
check("Enter straight after pasting never adds an older search result", (await addNote(deck)) === beforeEnter && /^Playlist · 50 songs/.test(await rows(deck)), await rows(deck));
const shortsRow = await pasteLink(ph, `https://www.youtube.com/shorts/${vids[2]}?list=RDMM${vids[2]}`);
check("a Shorts link with an unreadable playlist still offers its song", shortsRow === "Its playlist can't be read > Add", shortsRow);
const unreadable = await pasteLink(ph, `https://www.youtube.com/watch?v=${vids[1]}&list=RDMM${vids[1]}`);
check("a song whose playlist can't be read can still be added", unreadable === "Its playlist can't be read > Add", unreadable);


// --- A second deck tab ---------------------------------------------------------------------------
// Last, because moving the deck stops the first tab's music.
const secondTarget = await (await fetch("http://127.0.0.1:9751/json/new?about:blank", { method: "PUT" })).json();
const second = await tab(secondTarget.webSocketDebuggerUrl);
const blockedTitle = (page: typeof deck) => page.ev(`document.getElementById("blocked").hidden ? "" : document.getElementById("blocked-title").textContent`);
await second.cdp("Page.enable"); await second.cdp("Page.navigate", { url: HOST + "/player.html" }); await Bun.sleep(2000);
check("a second deck tab asks before taking the music", /open in another tab/.test(await blockedTitle(second)) && (await blockedTitle(deck)) === "", await blockedTitle(second));
await second.ev(`document.getElementById("blocked-action").click()`); await Bun.sleep(2000);
check("then it moves the deck there", (await blockedTitle(second)) === "" && /open in another tab/.test(await blockedTitle(deck)) && (await second.ev("location.search")) === "", await blockedTitle(deck));
await second.cdp("Page.reload"); await Bun.sleep(2000);
check("reloading the only deck doesn't ask", (await blockedTitle(second)) === "", await blockedTitle(second));
} finally {
  proc?.kill();
  await stop();
  rmSync(profileDir, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? `\nAll ${results.length} end-to-end checks passed.` : `\n${failed} end-to-end check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
