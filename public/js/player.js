import { initHostTools, renderInvites, showMessage } from "./host-tools.js";
import { confirmAction, showNotice } from "./dialogs.js";
import { attachActingHosts } from "./acting-hosts.js";
import { attachAsks } from "./asks.js";
import { createRemotePlayback } from "./remote-playback.js";
import { renderKeyed } from "./keyed-list.js";
import { attachPositionMoves, positionInput } from "./move-position.js";
import { attachSwapButtons, swapButton } from "./swap-button.js";
import { attachTabs } from "./tabs.js";
import { attachTvMode } from "./tv-mode.js";
import { attachBanterReview } from "./banter-review.js";
import { attachChat, isEmojiOnly, knownPeople, nameTone, shoutOutParts } from "./chat.js";
import { attachPolls } from "./polls.js";
import { attachPollScreen } from "./poll-screen.js";
import { attachPollSection } from "./poll-section.js";
import { badgeMarks } from "./badges.js";
import { mentionParts, renderMentionParts } from "./mentions.js";
import { attachCopyLinkButton, downloadInviteCard, fetchInvite } from "./invite.js";
import { initPeople, removeHost, renderPeople, setBadges, setCohosts, setHosts } from "./people.js";
import { setServerTime } from "./quiz-clock.js";
import { groupByRound } from "./rounds.js";
import { displayTitle } from "./titles.js";
import { formatTime } from "./format-time.js";
import { createUndoableRemoval } from "./undo.js";
import { attachHistory } from "./history.js";
import { attachThemeToggle } from "./theme-toggle.js";
import { describeWhosHere } from "./whos-here.js";

// The host deck. The server owns "what is playing"; this page owns the actual YouTube player
// and reports back what happened (ended, failed, progress). It never advances the queue itself.
// Opened on another device by someone acting as host, it has every control but no player.
const IS_SPEAKER = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

const PROGRESS_REPORT_MS = 5000;
// While timed lyrics show, phones need the position often enough to change lines on time.
const LYRICS_PROGRESS_REPORT_MS = 1000;
const LYRICS_TICK_MS = 200;
const HIDE_CAPTIONS_MS = 1000;
const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2 };
// 2 bad id · 5 HTML5 error · 100 removed/private · 101/150 embedding blocked · 153 missing referrer
const YT_UNPLAYABLE = new Set([2, 5, 100, 101, 150, 153]);

const $ = (id) => document.getElementById(id);
const ui = {
  status: $("status"),
  statusLabel: $("status-label"),
  modeOptions: [...document.querySelectorAll(".mode-option[data-mode]")],
  idleCard: $("idle-card"),
  handoffCard: $("handoff-card"),
  handoffEyebrow: $("handoff-eyebrow"),
  handoffTitle: $("handoff-title"),
  handoffBody: $("handoff-body"),
  handoffOpen: $("handoff-open"),
  handoffDone: $("handoff-done"),
  nowTitle: $("now-title"),
  nowMeta: $("now-meta"),
  nowAddedBy: $("now-added-by"),
  progressFill: $("progress-fill"),
  timePosition: $("time-position"),
  timeDuration: $("time-duration"),
  playPause: $("play-pause"),
  skip: $("skip"),
  joinCode: $("join-code"),
  joinUrls: $("join-urls"),
  joinQr: $("join-qr"),
  tvJoin: $("tv-join"),
  tvJoinQr: $("tv-join-qr"),
  tvJoinCode: $("tv-join-code"),
  joinCard: $("join-card"),
  joinDownload: $("join-download"),
  joinCopy: $("join-copy"),
  qrToggle: $("qr-toggle"),
  shoutOutsToggle: $("shout-outs-toggle"),
  banterToggle: $("banter-toggle"),
  guestBanterToggle: $("guest-banter-toggle"),
  lyricsToggle: $("lyrics-toggle"),
  guestPollsToggle: $("guest-polls-toggle"),
  queueOrderOptions: document.querySelectorAll("#queue-order [data-queue-order]"),
  volume: $("volume"),
  newSession: $("new-session"),
  upnext: $("upnext"),
  queueCount: $("queue-count"),
  start: $("start"),
  startButton: $("start-button"),
  blocked: $("blocked"),
  blockedTitle: $("blocked-title"),
  blockedBody: $("blocked-body"),
  blockedAction: $("blocked-action"),
};

const HANDOFF_COPY = {
  "youtube-music-mode": {
    eyebrow: "YouTube Music mode",
    title: "Play it in YouTube Music.",
    body: "Open the track, then press Done when it finishes and the deck moves on.",
    open: "Open in YouTube Music ↗",
    url: (id) => `https://music.youtube.com/watch?v=${id}`,
  },
  "blocked-on-add": {
    eyebrow: "Plays on YouTube",
    title: "This one won't play here.",
    body: "Its owner blocks playback outside YouTube. Open it there, then press Done when it ends.",
    open: "Open on YouTube ↗",
    url: (id) => `https://www.youtube.com/watch?v=${id}`,
  },
  "blocked-on-play": {
    eyebrow: "Plays on YouTube",
    title: "YouTube refused to play this here.",
    body: "It may be age-restricted or blocked for other sites. Open it on YouTube, then press Done when it ends.",
    open: "Open on YouTube ↗",
    url: (id) => `https://www.youtube.com/watch?v=${id}`,
  },
};

let socket = null;
let room = null;
// YouTube's error number for the song it last refused: only this browser hears it.
let lastYouTubeError = null;
// Songs refused one after another with none playing between: past one, the browser is the likelier cause.
let refusalsInARow = 0;
const REFUSALS_BEFORE_BLAMING_BROWSER = 2;
let ytPlayer = null;
let ytReady = false;
let loadedTrackId = null;
let started = false;
let connectedOnce = false;
let invite = null;
// Phones can't open this page's localhost address, so links to polls use the first Wi-Fi one.
let guestAddress = location.origin;
// Whose deck this is when it isn't the host machine's; from the server's welcome.
let mySeatId = null;
let blockedGoTo = location.href;
// Opens the deck here even though another tab has it.
const TAKE_OVER_URL = "/player.html?here";
// After a reload, the server may take a moment to notice that this tab's last connection closed.
const DECK_RECHECK_MS = 400;

// --- Server connection -----------------------------------------------------

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function connect() {
  socket = new WebSocket(`ws://${location.host}/ws/player`);
  let opened = false;

  socket.addEventListener("open", () => {
    opened = true;
    connectedOnce = true;
    ui.blocked.hidden = true;
    setStatus("live", "Live");
    if (started) send({ type: "ready" });
  });

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "host-welcome") {
      mySeatId = message.seatId;
      renderJoin(message.join);
      applyRoom(message.room);
      applyChat(message.chat ?? [], { announce: false });
    } else if (message.type === "control") {
      applyControl(message);
    } else if (message.type === "asks") {
      renderAsks(message.asks);
    } else if (message.type === "chat") {
      applyChat(message.messages, { announce: true });
    } else if (message.type === "join") {
      // The host machine changed networks or a new session began: the code, address and QR are stale.
      renderJoin(message.join);
      loadInvite().then(() => room && renderSharing(room.sharedQr));
    } else if (message.type === "room") {
      applyRoom(message.room);
    } else if (message.type === "saved") {
      renderSaved(message.saved);
    } else if (message.type === "polls") {
      setServerTime(message.now);
      applyPolls(message.polls);
    } else if (message.type === "everyone-saved") {
      renderEveryoneSaved(message.lists);
    } else if (message.type === "saved-dropped") {
      showMessage("add-message", `“${displayTitle(message.title)}” came off your saved list: someone else queued it first.`);
    } else if (message.type === "acting-hosts") {
      renderActingHosts(message.people);
    } else if (message.type === "progress") {
      if (!IS_SPEAKER) {
        remote.progress(message);
        renderPlayPause(remote.isPaused());
      }
    } else if (message.type === "invites") {
      renderInvites(message.invites);
    } else if (message.type === "reaction") {
      showReaction(message.reaction, message.name);
    } else if (message.type === "people") {
      renderPeople(message.people);
    } else if (message.type === "kicked" && message.reason === "hosting-ended") {
      showNotHost("You're no longer a host.");
    } else if (message.type === "kicked") {
      showBlocked("Deck moved", "The deck is open in another tab.", "Only one tab can be the speaker. Use this one instead?", "Use this tab", TAKE_OVER_URL);
    }
  });

  socket.addEventListener("close", () => {
    if (!ui.blocked.hidden) return;
    // Never opened: the server refused the upgrade, which only happens off the host machine.
    if (!opened && !connectedOnce) {
      showBlocked(
        "Host only",
        "Open the deck on the host machine.",
        `The player only runs on the computer that started JammingTunes, at http://localhost:${location.port}/player.html`,
        "Try again",
      );
      return;
    }
    setStatus("reconnecting", "Reconnecting");
    setTimeout(IS_SPEAKER ? connect : reconnectRemote, 1500);
  });
}

// The seat may have changed while the connection was down, so ask before trying again.
async function reconnectRemote() {
  try {
    if (!(await hostingState()).isHost) return location.reload();
  } catch (error) {
    console.warn("Couldn't reach the host yet:", error);
  }
  connect();
}

async function hostingState() {
  const response = await fetch("/api/hosting");
  if (!response.ok) throw new Error(`Checking who's a host failed with ${response.status}`);
  return response.json();
}

// Connecting takes the music from any other tab, so ask first when there is one.
async function openSpeakerDeck() {
  const takesOver = new URLSearchParams(location.search).has("here");
  if (takesOver) history.replaceState(null, "", location.pathname);
  else if (await isOpenElsewhere()) {
    return showBlocked("Already open", "The deck is open in another tab.", "Only one tab can play the music. Move it here?", "Use this tab", TAKE_OVER_URL);
  }
  openDeck();
}

async function isOpenElsewhere() {
  try {
    if (!(await hostingState()).deckOpen) return false;
    await new Promise((resolve) => setTimeout(resolve, DECK_RECHECK_MS));
    return (await hostingState()).deckOpen;
  } catch (error) {
    console.warn("Couldn't check for another deck, so opening this one:", error);
    return false;
  }
}

async function openRemoteDeck() {
  let state = await hostingState();
  // A device that joined before gets its seat back first, as on the join page.
  if (!state.isSeated && (await fetch("/api/rejoin", { method: "POST" })).ok) state = await hostingState();
  if (state.isHost) return openDeck();
  if (state.isSeated) showNotHost("You're not a host yet.");
  else showBlocked("Not joined", "Join the room first.", "Then ask the host to make you a host.", "Join the room", "/");
}

function showNotHost(title) {
  showBlocked("Not a host", title, "Ask the host to press Make host by your name in People.", "Go to the room", "/room.html");
}

function setStatus(state, label) {
  ui.status.dataset.state = state;
  ui.statusLabel.textContent = label;
}

// goTo: where the button leads; without it, it reloads this page.
function showBlocked(eyebrow, title, body, action, goTo = location.href) {
  blockedGoTo = goTo;
  ytPlayer?.pauseVideo?.();
  setStatus("moved", eyebrow);
  ui.blockedTitle.textContent = title;
  ui.blockedBody.textContent = body;
  ui.blockedAction.textContent = action;
  ui.blocked.hidden = false;
}

// --- Rendering -------------------------------------------------------------

async function loadInvite() {
  try {
    invite = await fetchInvite();
    ui.joinQr.innerHTML = invite.qrSvg; // server-generated SVG, no user input
    ui.tvJoinQr.innerHTML = invite.qrSvg;
    ui.joinDownload.disabled = false;
    ui.joinCopy.disabled = false;
  } catch (error) {
    console.error("Could not load the invite QR:", error);
    ui.joinQr.hidden = true;
  }
}

// The saved volume is applied to the player and the slider, unless the host is mid-drag.
function applyVolume(volume) {
  if (document.activeElement !== ui.volume) ui.volume.value = String(volume);
  if (ytReady) ytPlayer.setVolume(volume);
}

// One switch hides the whole join card here and the Invite button on every guest's screen.
function renderSharing(enabled) {
  ui.qrToggle.setAttribute("aria-checked", String(enabled));
  ui.joinCard.hidden = !enabled;
  ui.tvJoin.dataset.shared = String(enabled);
  ui.joinQr.hidden = invite === null;
}

function renderJoin(join) {
  ui.joinCode.textContent = `${join.accessCode.slice(0, 3)} ${join.accessCode.slice(3)}`;
  ui.tvJoinCode.textContent = ui.joinCode.textContent;
  guestAddress = join.joinUrls[0] ?? location.origin;
  const urls = join.joinUrls.length ? join.joinUrls : ["No network found — connect to Wi-Fi"];
  $("tv-join-url").textContent = guestAddress.replace("http://", "");
  ui.joinUrls.replaceChildren(...urls.map((url) => Object.assign(document.createElement("li"), { textContent: url })));
}

const renderHistory = attachHistory({
  section: $("history"),
  list: $("history-list"),
  count: $("history-count"),
  form: $("add-form"),
  input: $("link"),
});

function queuedVideoIds(state) {
  return new Set([...state.queue.map((track) => track.videoId), ...(state.nowPlaying ? [state.nowPlaying.track.videoId] : [])]);
}

function applyRoom(next) {
  room = next;
  renderModeSwitch(room.mode);
  $("deck-here").textContent = describeWhosHere((room.online ?? []).filter((person) => person.seatId !== HOST_SEAT_ID).map((person) => person.name));
  renderSharing(room.sharedQr);
  applyVolume(room.volume);
  if (document.activeElement !== $("song-limit")) $("song-limit").value = String(room.maxSongMinutes);
  renderUpNext(room.queue.filter((track) => !hostRemoval.isPending(track.id)));
  renderNowPlaying(room.nowPlaying);
  renderHistory(room.history, queuedVideoIds(room), room.nowPlaying?.track.videoId ?? null);
  renderSkipVotes(room.skipVotes);
  renderDeckReactions(room.reactions, Boolean(room.nowPlaying));
  setCohosts(room.cohosts ?? []);
  setHosts(room.hosts ?? []);
  setBadges(room.badges ?? {});
  ui.shoutOutsToggle.setAttribute("aria-checked", String(room.shoutOuts));
  ui.banterToggle.setAttribute("aria-checked", String(room.banterOn));
  ui.guestBanterToggle.setAttribute("aria-checked", String(room.guestBanterOn));
  renderBanterReview(room.banterReview);
  renderQueueOrder(room.queueOrder ?? "fair");
  ui.lyricsToggle.setAttribute("aria-checked", String(room.lyricsOn));
  ui.guestPollsToggle.setAttribute("aria-checked", String(room.guestPolls));
  syncPlayer();
  if (!IS_SPEAKER) {
    remote.show(room.nowPlaying);
    renderPlayPause(remote.isPaused());
  }
}

function renderModeSwitch(mode) {
  for (const option of ui.modeOptions) option.setAttribute("aria-checked", String(option.dataset.mode === mode));
}

// Whose saved lists have songs, the host's included: their songs in Up next can swap with the first.
const savedCounts = { host: 0, guests: new Set() };

function hasSaved(seatId) {
  return seatId === HOST_SEAT_ID ? savedCounts.host > 0 : savedCounts.guests.has(seatId);
}

function refreshUpNext() {
  if (room) renderUpNext(room.queue.filter((track) => !hostRemoval.isPending(track.id)));
}

function roundHeading(title) {
  const item = Object.assign(document.createElement("li"), { className: "round-heading" });
  item.append(Object.assign(document.createElement("h3"), { textContent: title }));
  return item;
}

function renderUpNext(queue) {
  ui.queueCount.textContent = queue.length === 1 ? "1 track" : `${queue.length} tracks`;
  const positions = new Map(queue.map((track, index) => [track.id, index]));
  const rows = groupByRound(queue, room.nowPlaying?.track.addedBy.seatId ?? null, room.queueOrder ?? "fair").flatMap(({ title, tracks }) => [
    ...(title ? [{ heading: title }] : []),
    ...tracks.map((track) => ({ track, index: positions.get(track.id) })),
  ]);
  renderKeyed(ui.upnext, rows, {
    key: ({ heading, track }) => heading ?? track.id,
    signature: ({ heading, track, index }) => heading ?? [track, index, queue.length, room.badges?.[track.addedBy.seatId], room.queueOrder, hasSaved(track.addedBy.seatId)],
    render: ({ heading, track, index }) => {
      if (heading) return roundHeading(heading);
      const item = document.createElement("li");
      const art = Object.assign(document.createElement("img"), {
        className: "upnext-art",
        src: `https://i.ytimg.com/vi/${encodeURIComponent(track.videoId)}/mqdefault.jpg`,
        alt: "",
        loading: "lazy",
      });
      const text = document.createElement("div");
      text.append(
        Object.assign(document.createElement("div"), { className: "upnext-title", textContent: displayTitle(track.title), title: track.title }),
        Object.assign(document.createElement("div"), { className: "upnext-meta", textContent: `added by ${track.addedBy.name}` }),
      );
      text.lastChild.append(...badgeMarks(room.badges?.[track.addedBy.seatId]));
      const remove = Object.assign(document.createElement("button"), {
        type: "button",
        className: "text-button",
        textContent: "Remove",
      });
      remove.dataset.trackId = track.id;
      remove.setAttribute("aria-label", `Remove ${track.title}`);
      const actions = document.createElement("div");
      actions.className = "upnext-actions";
      if (VOTE_ORDERS.has(room.queueOrder)) actions.append(...voteStanding(track));
      actions.append(
        moveButton(track, "up", index === 0),
        positionInput({ id: track.id, position: index + 1, total: queue.length, label: `Position of ${track.title}` }),
        moveButton(track, "down", index === queue.length - 1),
      );
      if (hasSaved(track.addedBy.seatId)) {
        const whose = track.addedBy.seatId === HOST_SEAT_ID ? "your" : `${track.addedBy.name}'s`;
        actions.append(swapButton({ id: track.id, text: "Later", label: `Swap ${track.title} with ${whose} next saved song`, className: "text-button" }));
      }
      actions.append(remove);
      item.append(art, text, actions);
      return item;
    },
  });
}

// --- Lyrics: the current timed line and the next, over the video. Read straight from the player. ---

/** The index of the line being sung at this position, or -1 before the first. */
function lyricIndexAt(lines, position) {
  let index = -1;
  for (let i = 0; i < lines.length && lines[i].at <= position; i++) index = i;
  return index;
}

/** The timed lyrics of the song this deck is playing, or null. */
function playingLyrics() {
  const lyrics = room?.lyrics;
  const playing = lyrics?.kind === "synced" && lyrics.trackId === currentTrackId() && loadedTrackId === lyrics.trackId && ytPlayer?.getCurrentTime;
  return playing ? lyrics : null;
}

// YouTube turns its own captions on for each video, which would show the words twice. Unloading them
// too soon after a song starts does nothing, and no event says when it would work, so this repeats.
// Songs without timed lyrics keep YouTube's captions.
function hideYouTubeCaptions() {
  if (playingLyrics()) ytPlayer.unloadModule("captions");
}

function renderDeckLyrics() {
  const layer = $("lyrics-layer");
  const lyrics = playingLyrics();
  if (!lyrics) {
    layer.hidden = true;
    return;
  }
  const index = lyricIndexAt(lyrics.lines, ytPlayer.getCurrentTime() || 0);
  const current = lyrics.lines[index]?.text ?? "";
  const next = lyrics.lines[index + 1]?.text ?? "";
  layer.hidden = !current && !next;
  if ($("lyrics-current").textContent !== current) $("lyrics-current").textContent = current;
  if ($("lyrics-next").textContent !== next) $("lyrics-next").textContent = next;
}

// --- Queue order: taking turns, votes within turns, most votes, or first come first served ---

const VOTE_ORDERS = new Set(["vote", "top"]);

const QUEUE_ORDER_NOTES = {
  fair: ["One song per person each round.", "One song per person each round. You can move or remove any song."],
  vote: [
    "Guests vote on songs. Everyone still gets one song per round; within a round, the most votes play first.",
    "Votes sort each round. A song you move stays pinned where you put it until you unpin it.",
  ],
  top: [
    "Guests vote on songs, and the most votes play first, whoever added them. Each person can still queue only four.",
    "Votes set the order. A song you move stays pinned where you put it until you unpin it.",
  ],
  open: ["Songs play in the order they were added. Each person can still queue only four.", "Songs play in the order they were added. You can move or remove any song."],
};

function renderQueueOrder(order) {
  for (const option of ui.queueOrderOptions) option.setAttribute("aria-checked", String(option.dataset.queueOrder === order));
  const [settingsNote, upnextNote] = QUEUE_ORDER_NOTES[order] ?? QUEUE_ORDER_NOTES.fair;
  $("queue-order-note").textContent = settingsNote;
  $("upnext-note").textContent = upnextNote;
}

for (const option of ui.queueOrderOptions) {
  option.addEventListener("click", () => send({ type: "queue-order", order: option.dataset.queueOrder }));
}

// In vote order each song shows its votes, and a pinned one says so with a way to let it go.
function voteStanding(track) {
  const votes = track.votes?.length ?? 0;
  const count = Object.assign(document.createElement("span"), { className: "vote-count", textContent: votes === 1 ? "1 vote" : `${votes} votes` });
  if (!track.pinned) return [count];
  const unpin = Object.assign(document.createElement("button"), { type: "button", className: "text-button pin-button", textContent: "Unpin" });
  unpin.dataset.unpin = track.id;
  unpin.setAttribute("aria-label", `Unpin ${track.title} so votes can move it`);
  return [count, unpin];
}

async function unpinTrack(event) {
  const button = event.target.closest("button[data-unpin]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/host/queue/${encodeURIComponent(button.dataset.unpin)}/unpin`, { method: "POST" });
    if (!response.ok && response.status !== 409) throw new Error(`Unpin failed with ${response.status}`);
  } catch (error) {
    console.error(error);
    button.disabled = false;
  }
}

// --- Saved for later: the host's own songs past the cap, private to the deck ---

const savedSection = $("deck-saved");
const savedList = $("deck-saved-list");

function renderSaved(saved) {
  const changed = (savedCounts.host > 0) !== (saved.length > 0);
  savedCounts.host = saved.length;
  if (changed) refreshUpNext();
  savedSection.hidden = saved.length === 0;
  $("deck-saved-count").textContent = saved.length === 1 ? "1 song" : `${saved.length} songs`;
  renderKeyed(savedList, saved, {
    key: (track) => track.id,
    signature: (track, index) => [track, index, saved.length],
    render: (track, index) => {
      const item = document.createElement("li");
      // The one that goes in next says so in place of its number.
      if (index === 0) item.dataset.next = "true";
      const art = Object.assign(document.createElement("img"), {
        className: "upnext-art",
        src: `https://i.ytimg.com/vi/${encodeURIComponent(track.videoId)}/mqdefault.jpg`,
        alt: "",
        loading: "lazy",
      });
      const text = document.createElement("div");
      text.append(
        Object.assign(document.createElement("div"), { className: "upnext-title", textContent: displayTitle(track.title), title: track.title }),
        Object.assign(document.createElement("div"), { className: "upnext-meta", textContent: track.channel }),
      );
      const remove = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "Remove" });
      remove.dataset.savedRemove = track.id;
      remove.setAttribute("aria-label", `Remove ${track.title} from saved for later`);
      const actions = document.createElement("div");
      actions.className = "upnext-actions";
      actions.append(
        savedMoveButton(track, "up", index === 0),
        positionInput({ id: track.id, position: index + 1, total: saved.length, label: `Position of ${track.title} in saved for later` }),
        savedMoveButton(track, "down", index === saved.length - 1),
        swapButton({ id: track.id, text: "Now", label: `Swap ${track.title} into Up next for your last song there`, className: "text-button" }),
        remove,
      );
      item.append(art, text, actions);
      return item;
    },
  });
}

function savedMoveButton(track, direction, atEnd) {
  const button = Object.assign(document.createElement("button"), {
    type: "button",
    className: "text-button move-button",
    textContent: direction === "up" ? "↑" : "↓",
    disabled: atEnd,
  });
  button.dataset.savedMove = track.id;
  button.dataset.direction = direction;
  button.setAttribute("aria-label", `Move ${track.title} ${direction === "up" ? "earlier" : "later"} in saved for later`);
  return button;
}

async function changeSaved(event) {
  const button = event.target.closest("button[data-saved-move], button[data-saved-remove]");
  if (!button) return;
  const id = button.dataset.savedMove ?? button.dataset.savedRemove;
  const isMove = Boolean(button.dataset.savedMove);
  button.disabled = true;
  try {
    const response = await fetch(`/api/host/saved/${encodeURIComponent(id)}${isMove ? "/move" : ""}`, {
      method: isMove ? "POST" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: isMove ? JSON.stringify({ direction: button.dataset.direction }) : undefined,
    });
    if (!response.ok) throw new Error(`Changing a saved song failed with ${response.status}`);
  } catch (error) {
    console.error(error);
    showMessage("add-message", "Couldn't change your saved songs.", "error");
    button.disabled = false;
  }
}

savedList.addEventListener("click", changeSaved);
attachSwapButtons(savedList, (id) => `/api/host/saved/${encodeURIComponent(id)}/to-queue`, (message) => showMessage("add-message", message, "error"));
attachPositionMoves(savedList, (id) => `/api/host/saved/${encodeURIComponent(id)}/move`, (message) => showMessage("add-message", message, "error"));

// --- Everyone's saved songs: guests' lists, for the host to check before they reach Up next ---

const everyoneSaved = $("everyone-saved");
const everyonePeople = $("everyone-saved-people");
// Which people the host has opened, so a room update doesn't fold them back up.
const openSavedSeats = new Set();

function renderEveryoneSaved(lists) {
  const seats = new Set(lists.filter((list) => list.tracks.length > 0).map((list) => list.seatId));
  const changed = seats.size !== savedCounts.guests.size || [...seats].some((seat) => !savedCounts.guests.has(seat));
  savedCounts.guests = seats;
  if (changed) refreshUpNext();
  const songs = lists.reduce((total, list) => total + list.tracks.length, 0);
  everyoneSaved.hidden = songs === 0;
  $("everyone-saved-count").textContent =
    `${songs === 1 ? "1 song" : `${songs} songs`} from ${lists.length === 1 ? "1 person" : `${lists.length} people`}`;
  renderKeyed(everyonePeople, lists, {
    key: (list) => list.seatId,
    signature: (list) => list,
    render: renderSavedPerson,
  });
}

function renderSavedPerson(list) {
  const group = document.createElement("details");
  group.className = "fold everyone-saved-person";
  group.open = openSavedSeats.has(list.seatId);
  group.addEventListener("toggle", () => {
    if (group.open) openSavedSeats.add(list.seatId);
    else openSavedSeats.delete(list.seatId);
  });
  const summary = document.createElement("summary");
  summary.className = "section-label";
  summary.append(
    Object.assign(document.createElement("span"), { className: nameTone(list.seatId), textContent: list.name }),
    Object.assign(document.createElement("span"), { className: "side", textContent: String(list.tracks.length) }),
  );
  const songs = document.createElement("ol");
  songs.className = "upnext deck-saved-list";
  songs.append(...list.tracks.map((track, index) => renderGuestSavedRow(track, index, list)));
  group.append(summary, songs);
  return group;
}

// The host audits a guest's list like Up next: reorder it or take songs out.
function renderGuestSavedRow(track, index, { name: owner, tracks }) {
  const item = document.createElement("li");
  if (index === 0) item.dataset.next = "true";
  const art = Object.assign(document.createElement("img"), {
    className: "upnext-art",
    src: `https://i.ytimg.com/vi/${encodeURIComponent(track.videoId)}/mqdefault.jpg`,
    alt: "",
    loading: "lazy",
  });
  const text = document.createElement("div");
  text.append(
    Object.assign(document.createElement("div"), { className: "upnext-title", textContent: displayTitle(track.title), title: track.title }),
    Object.assign(document.createElement("div"), { className: "upnext-meta", textContent: track.channel }),
  );
  const remove = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: "Remove" });
  remove.dataset.guestSavedRemove = track.id;
  remove.setAttribute("aria-label", `Remove ${track.title} from ${owner}'s saved songs`);
  const actions = document.createElement("div");
  actions.className = "upnext-actions";
  actions.append(
    guestSavedMoveButton(track, "up", index === 0, owner),
    positionInput({ id: track.id, position: index + 1, total: tracks.length, label: `Position of ${track.title} in ${owner}'s saved songs` }),
    guestSavedMoveButton(track, "down", index === tracks.length - 1, owner),
    swapButton({ id: track.id, text: "Now", label: `Swap ${track.title} into Up next for ${owner}'s last song there`, className: "text-button" }),
    remove,
  );
  item.append(art, text, actions);
  return item;
}

function guestSavedMoveButton(track, direction, atEnd, owner) {
  const button = Object.assign(document.createElement("button"), {
    type: "button",
    className: "text-button move-button",
    textContent: direction === "up" ? "↑" : "↓",
    disabled: atEnd,
  });
  button.dataset.guestSavedMove = track.id;
  button.dataset.direction = direction;
  button.setAttribute("aria-label", `Move ${track.title} ${direction === "up" ? "earlier" : "later"} in ${owner}'s saved songs`);
  return button;
}

everyonePeople.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-guest-saved-move]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/host/everyone-saved/${encodeURIComponent(button.dataset.guestSavedMove)}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction: button.dataset.direction }),
    });
    if (!response.ok && response.status !== 404 && response.status !== 409) throw new Error(`Move failed with ${response.status}`);
  } catch (error) {
    console.error(error);
    button.disabled = false;
  }
});

everyonePeople.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-guest-saved-remove]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/host/everyone-saved/${encodeURIComponent(button.dataset.guestSavedRemove)}`, { method: "DELETE" });
    if (!response.ok && response.status !== 404) throw new Error(`Remove failed with ${response.status}`);
  } catch (error) {
    console.error(error);
    button.disabled = false;
  }
});

// The host can override the fair order, one step at a time.
function moveButton(track, direction, atEnd) {
  const button = Object.assign(document.createElement("button"), {
    type: "button",
    className: "text-button move-button",
    textContent: direction === "up" ? "↑" : "↓",
    disabled: atEnd,
  });
  button.dataset.moveId = track.id;
  button.dataset.direction = direction;
  button.setAttribute("aria-label", `Move ${track.title} ${direction}`);
  return button;
}

async function moveTrackAsHost(event) {
  const button = event.target.closest("button[data-move-id]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/host/queue/${encodeURIComponent(button.dataset.moveId)}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction: button.dataset.direction }),
    });
    if (!response.ok) throw new Error(`Move failed with ${response.status}`);
  } catch (error) {
    console.error(error);
    button.disabled = false;
  }
}

// Host moderation: remove anyone's song. The queue re-renders from the server's broadcast.
const hostRemoval = createUndoableRemoval({
  deleteUrl: (trackId) => `/api/host/queue/${encodeURIComponent(trackId)}`,
  // Only the list changes; the player itself must not be touched by an undo.
  onChange: () => room && renderUpNext(room.queue.filter((track) => !hostRemoval.isPending(track.id))),
  onError: (message) => console.error(message),
});

function removeTrackAsHost(event) {
  const button = event.target.closest("button[data-track-id]");
  if (!button) return;
  const track = room?.queue.find((t) => t.id === button.dataset.trackId);
  if (track) hostRemoval.remove(track.id, displayTitle(track.title));
}

function renderNowPlaying(now) {
  ui.idleCard.hidden = now !== null;
  ui.handoffCard.hidden = now?.status !== "needs-host";
  ui.playPause.disabled = !now || now.status === "needs-host";
  ui.skip.disabled = !now;

  if (!now) {
    ui.nowTitle.textContent = "Nothing yet";
    ui.nowMeta.textContent = "Waiting for the first track";
    ui.nowAddedBy.textContent = "";
    renderProgress(0, 0);
    return;
  }

  ui.nowTitle.textContent = displayTitle(now.track.title);
  ui.nowTitle.title = now.track.title;
  ui.nowMeta.textContent = now.track.channel;
  ui.nowAddedBy.textContent = `added by ${now.track.addedBy.name}`;
  ui.nowAddedBy.append(...badgeMarks(room.badges?.[now.track.addedBy.seatId]));

  if (now.status === "needs-host") {
    const copy = HANDOFF_COPY[now.reason];
    ui.handoffEyebrow.textContent = copy.eyebrow;
    ui.handoffTitle.textContent = copy.title;
    const errorCode = now.reason === "blocked-on-play" && lastYouTubeError?.trackId === now.track.id ? lastYouTubeError.code : null;
    const body =
      errorCode !== null && refusalsInARow >= REFUSALS_BEFORE_BLAMING_BROWSER
        ? "YouTube is refusing song after song in this browser. An ad blocker or this Chrome profile is the likely cause: try the deck in an incognito window."
        : copy.body;
    ui.handoffBody.textContent = errorCode === null ? body : `${body} (YouTube error ${errorCode})`;
    ui.handoffOpen.textContent = copy.open;
    ui.handoffOpen.href = copy.url(encodeURIComponent(now.track.videoId));
    renderProgress(0, 0);
  }
}

function renderProgress(position, duration) {
  const ratio = duration > 0 ? Math.min(position / duration, 1) : 0;
  ui.progressFill.style.width = `${ratio * 100}%`;
  ui.timePosition.textContent = formatTime(position);
  ui.timeDuration.textContent = formatTime(duration);
  $("now-times").hidden = duration === 0;
}

// --- YouTube player --------------------------------------------------------

function currentTrackId() {
  return room?.nowPlaying?.track.id ?? null;
}

function syncPlayer() {
  if (!ytReady || !started) return;
  const now = room?.nowPlaying;
  const shouldPlayHere = now && now.status !== "needs-host";

  if (!shouldPlayHere) {
    if (loadedTrackId !== null) ytPlayer.stopVideo();
    loadedTrackId = null;
    return;
  }
  if (loadedTrackId !== now.track.id) {
    loadedTrackId = now.track.id;
    ytPlayer.loadVideoById(now.track.videoId);
  }
}

function reportProgress() {
  const trackId = currentTrackId();
  if (!trackId || loadedTrackId !== trackId || !ytPlayer?.getCurrentTime) return;
  const state = ytPlayer.getPlayerState();
  send({
    type: "progress",
    trackId,
    positionSeconds: ytPlayer.getCurrentTime() || 0,
    durationSeconds: ytPlayer.getDuration() || 0,
    paused: state !== YT_STATE.PLAYING,
  });
}

function onPlayerStateChange(event) {
  const trackId = currentTrackId();
  if (!trackId || loadedTrackId !== trackId) return;

  if (event.data === YT_STATE.ENDED) {
    send({ type: "ended", trackId });
  } else if (event.data === YT_STATE.PLAYING || event.data === YT_STATE.PAUSED) {
    if (event.data === YT_STATE.PLAYING) refusalsInARow = 0;
    const paused = event.data === YT_STATE.PAUSED;
    renderPlayPause(paused);
    reportProgress();
  }
}

function renderPlayPause(paused) {
  ui.playPause.dataset.paused = String(paused);
  ui.playPause.setAttribute("aria-label", paused ? "Play" : "Pause");
}

function onPlayerError(event) {
  const trackId = currentTrackId();
  if (!trackId || !YT_UNPLAYABLE.has(event.data)) return;
  console.warn(`YouTube error ${event.data} for track ${trackId}`);
  if (lastYouTubeError?.trackId !== trackId) refusalsInARow += 1;
  lastYouTubeError = { trackId, code: event.data };
  send({ type: "failed", trackId });
}

function loadYouTubeApi() {
  window.onYouTubeIframeAPIReady = () => {
    ytPlayer = new YT.Player("yt-player", {
      playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
      events: {
        onReady: () => {
          ytReady = true;
          if (room) applyVolume(room.volume);
          syncPlayer();
        },
        onStateChange: onPlayerStateChange,
        onError: onPlayerError,
      },
    });
  };
  const script = document.createElement("script");
  script.src = "https://www.youtube.com/iframe_api";
  script.onerror = () =>
    showBlocked("Offline", "Can't reach YouTube.", "The host machine needs an internet connection to play songs.", "Reload");
  document.head.append(script);
}

// Local clock for the host's own progress bar; the server only gets a report every few seconds.
function tickProgress() {
  if (ytReady && loadedTrackId && loadedTrackId === currentTrackId()) {
    renderProgress(ytPlayer.getCurrentTime() || 0, ytPlayer.getDuration() || 0);
  }
}

// --- Controls --------------------------------------------------------------

ui.startButton.addEventListener("click", () => {
  started = true;
  ui.start.hidden = true;
  send({ type: "ready" });
  syncPlayer();
});

ui.playPause.addEventListener("click", () => {
  if (!IS_SPEAKER) return void remote.playOrPause();
  if (ytPlayer.getPlayerState() === YT_STATE.PLAYING) ytPlayer.pauseVideo();
  else ytPlayer.playVideo();
});

ui.skip.addEventListener("click", () => {
  const trackId = currentTrackId();
  if (trackId) send({ type: "skip", trackId });
});

// A co-host's pause, resume or volume, sent on by the server; the deck plays, so it acts.
function applyControl({ action, volume }) {
  if (action === "volume") {
    ui.volume.value = String(volume);
    ui.volume.dispatchEvent(new Event("input"));
    ui.volume.dispatchEvent(new Event("change"));
    return;
  }
  if (!ytReady) return;
  const playing = ytPlayer.getPlayerState() === YT_STATE.PLAYING;
  if (action === "pause" && playing) ytPlayer.pauseVideo();
  if (action === "resume" && !playing) ytPlayer.playVideo();
}

ui.handoffDone.addEventListener("click", () => {
  const trackId = currentTrackId();
  if (trackId) send({ type: "done", trackId });
});

for (const option of ui.modeOptions) {
  option.addEventListener("click", () => send({ type: "mode", mode: option.dataset.mode }));
}

ui.blockedAction.addEventListener("click", () => (blockedGoTo === location.href ? location.reload() : location.assign(blockedGoTo)));
ui.upnext.addEventListener("click", removeTrackAsHost);
ui.upnext.addEventListener("click", moveTrackAsHost);
attachSwapButtons(ui.upnext, (id) => `/api/host/queue/${encodeURIComponent(id)}/to-saved`, (message) => showMessage("add-message", message, "error"));
attachSwapButtons(everyonePeople, (id) => `/api/host/everyone-saved/${encodeURIComponent(id)}/to-queue`, (message) => showMessage("add-message", message, "error"));
attachPositionMoves(ui.upnext, (id) => `/api/host/queue/${encodeURIComponent(id)}/move`, (message) => showMessage("add-message", message, "error"));
attachPositionMoves(everyonePeople, (id) => `/api/host/everyone-saved/${encodeURIComponent(id)}/move`, (message) => showMessage("add-message", message, "error"));
ui.upnext.addEventListener("click", unpinTrack);

// Volume changes apply instantly; the server only hears the final value, to save it.
ui.volume.addEventListener("input", () => {
  if (ytReady) ytPlayer.setVolume(Number(ui.volume.value));
});
ui.volume.addEventListener("change", () => {
  const volume = Number(ui.volume.value);
  if (IS_SPEAKER) send({ type: "volume", volume });
  else remote.setVolume(volume);
});

// The song limit is sent when the host finishes editing it; out-of-range input snaps back.
$("song-limit").addEventListener("change", () => {
  const input = $("song-limit");
  const minutes = Number(input.value);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 180) {
    input.value = String(room?.maxSongMinutes ?? 15);
    return;
  }
  send({ type: "song-limit", minutes });
});

ui.newSession.addEventListener("click", async () => {
  const confirmed = await confirmAction({
    title: "Start a new session?",
    body: "The queue, everyone's seats and all personal invites are cleared, and the code changes.",
    confirmLabel: "Start new session",
  });
  if (!confirmed) return;
  ui.newSession.disabled = true;
  try {
    const response = await fetch("/api/host/new-session", { method: "POST" });
    if (!response.ok) throw new Error(`New session failed with ${response.status}`);
    location.reload();
  } catch (error) {
    console.error(error);
    ui.newSession.disabled = false;
    await showNotice({ title: "Couldn't start a new session", body: "Check that JammingTunes is still running." });
  }
});

ui.lyricsToggle.addEventListener("click", () => {
  send({ type: "lyrics", enabled: ui.lyricsToggle.getAttribute("aria-checked") !== "true" });
});

ui.guestPollsToggle.addEventListener("click", () => {
  send({ type: "guest-polls", enabled: ui.guestPollsToggle.getAttribute("aria-checked") !== "true" });
});
ui.shoutOutsToggle.addEventListener("click", () => {
  send({ type: "shout-outs", enabled: ui.shoutOutsToggle.getAttribute("aria-checked") !== "true" });
});

ui.banterToggle.addEventListener("click", () => {
  send({ type: "banter", enabled: ui.banterToggle.getAttribute("aria-checked") !== "true" });
});

ui.guestBanterToggle.addEventListener("click", () => {
  send({ type: "guest-banter", enabled: ui.guestBanterToggle.getAttribute("aria-checked") !== "true" });
});

ui.qrToggle.addEventListener("click", () => {
  send({ type: "shared-qr", enabled: ui.qrToggle.getAttribute("aria-checked") !== "true" });
});

attachCopyLinkButton(ui.joinCopy, () => invite?.link);

ui.joinDownload.addEventListener("click", async () => {
  ui.joinDownload.disabled = true;
  try {
    await downloadInviteCard(invite);
  } catch (error) {
    console.error("Could not create the invite image:", error);
  } finally {
    ui.joinDownload.disabled = false;
  }
});


const showControlError = (message) => showMessage("add-message", message, "error");
const remote = IS_SPEAKER ? null : createRemotePlayback({ renderProgress, onError: showControlError });
const renderActingHosts = attachActingHosts({ list: $("acting-hosts"), mySeatId: () => mySeatId, onEnd: removeHost });

function openDeck() {
  connect();
  loadInvite().then(() => room && renderSharing(room.sharedQr));
}

if (IS_SPEAKER) {
  loadYouTubeApi();
  openSpeakerDeck();
} else {
  document.body.dataset.remote = "true";
  // The browser may keep this page, still connected, for its Back button. Everyone would go on
  // seeing this person as hosting, so hang up when they leave and start fresh if they come back.
  window.addEventListener("pagehide", () => socket?.close());
  window.addEventListener("pageshow", (event) => event.persisted && location.reload());
  ui.start.hidden = true;
  openRemoteDeck().catch((error) => {
    console.error(error);
    showBlocked("Offline", "Can't reach the host.", "Check you're on the same Wi-Fi.", "Try again");
  });
}
initHostTools(() => (room ? queuedVideoIds(room) : new Set()));
rememberFolds();
document.addEventListener("keydown", onDeckShortcut);
initPeople();
attachTabs($("rail-tabs"), "jammingtunes.deck-tab");
if (IS_SPEAKER) attachTvMode($("tv-toggle"));
attachThemeToggle($("theme-toggle"));
setInterval(tickProgress, 1000);
// Reports every 5 seconds, or every second while timed lyrics show.
let lastProgressReport = 0;
setInterval(() => {
  const interval = room?.lyrics?.kind === "synced" ? LYRICS_PROGRESS_REPORT_MS : PROGRESS_REPORT_MS;
  if (performance.now() - lastProgressReport < interval - 50) return;
  lastProgressReport = performance.now();
  reportProgress();
}, LYRICS_PROGRESS_REPORT_MS);
setInterval(renderDeckLyrics, LYRICS_TICK_MS);
setInterval(hideYouTubeCaptions, HIDE_CAPTIONS_MS);

// Each foldable sidebar section remembers whether the host left it open, per browser.
function rememberFolds() {
  for (const fold of document.querySelectorAll("details[data-fold]")) {
    const key = `jammingtunes.fold.${fold.dataset.fold}`;
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) fold.open = saved === "open";
    } catch (error) {
      console.warn("Could not read the saved sidebar layout:", error);
    }
    fold.addEventListener("toggle", () => {
      try {
        localStorage.setItem(key, fold.open ? "open" : "closed");
      } catch (error) {
        console.warn("Could not save the sidebar layout:", error);
      }
    });
  }
}

// Space pauses or plays, N skips: the host is often across the room, reaching over the keyboard.
// Ignored while typing, and with modifier keys so browser shortcuts keep working.
function onDeckShortcut(event) {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest("input, textarea, select, button, manhole-toggle, summary, [contenteditable]")) return;
  const target = event.code === "Space" ? ui.playPause : event.key.toLowerCase() === "n" ? ui.skip : null;
  if (!target || target.disabled) return;
  event.preventDefault();
  target.click();
}

const REACTION_EMOJI = { love: "❤️", dislike: "👎", angry: "😠", laugh: "😂" };
// Matches the reaction-rise animation in player.css.
const REACTION_LIFETIME_MS = 2600;

// A guest's reaction rises over the video with their name, then disappears.
function showReaction(reaction, name) {
  const emoji = REACTION_EMOJI[reaction];
  if (!emoji) return;
  const float = document.createElement("div");
  float.className = "reaction-float";
  float.style.left = `${8 + Math.random() * 78}%`;
  float.append(
    Object.assign(document.createElement("span"), { className: "reaction-emoji", textContent: emoji }),
    Object.assign(document.createElement("span"), { className: "reaction-name", textContent: name }),
  );
  // A timer, not animationend: background tabs pause animations, and the floats would pile up.
  setTimeout(() => float.remove(), REACTION_LIFETIME_MS);
  $("reaction-layer").append(float);
}

function renderSkipVotes({ count, needed }) {
  const label = $("skip-votes");
  label.hidden = count === 0;
  label.textContent = `Skip votes ${count} of ${needed}`;
}

// The host reacts like a guest, as "Host": one reaction per song, with everyone's counts.
const HOST_SEAT_ID = "host";

function renderDeckReactions(tally, playing) {
  $("deck-reactions").hidden = !playing;
  for (const button of document.querySelectorAll("#deck-reactions button[data-reaction]")) {
    const people = tally?.[button.dataset.reaction] ?? [];
    button.querySelector(".deck-reaction-count").textContent = people.length > 0 ? String(people.length) : "";
    button.setAttribute("aria-pressed", String(people.includes(HOST_SEAT_ID)));
    button.setAttribute("aria-label", people.length > 0 ? `${button.dataset.label}, ${people.length}` : button.dataset.label);
  }
}

async function reactAsHost(event) {
  const button = event.target.closest("button[data-reaction]");
  if (!button || button.getAttribute("aria-pressed") === "true") return;
  try {
    const response = await fetch("/api/host/react", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reaction: button.dataset.reaction }),
    });
    // 429 means a tap came too fast; it is dropped on purpose, like on the guest page.
    if (!response.ok && response.status !== 429) throw new Error(`Reaction failed with ${response.status}`);
  } catch (error) {
    console.error(error);
  }
}

$("deck-reactions").addEventListener("click", reactAsHost);

const polls = attachPolls({
  startUrl: "/api/host/poll",
  voteUrl: (id) => `/api/host/poll/${encodeURIComponent(id)}/vote`,
  nextUrl: (id) => `/api/host/poll/${encodeURIComponent(id)}/next`,
  closeUrl: (id) => `/api/host/poll/${encodeURIComponent(id)}/close`,
  linkBase: () => guestAddress,
  mySeatId: () => HOST_SEAT_ID,
  onError: (message) => showMessage("quiz-status", message, "error"),
  onOpen: openPoll,
});
const pollSection = attachPollSection({
  openList: $("quiz-open"),
  earlier: $("quiz-earlier"),
  earlierList: $("quiz-earlier-list"),
  empty: $("quiz-empty"),
  onNext: polls.showNext,
  canClose: () => true,
  sharedScreen: true,
});
const showTalk = attachTabs($("talk-tabs"), "jammingtunes.deck-talk", (tabId) => {
  // A hidden list can't be scrolled, so catch up with the newest message now.
  if (tabId === "tab-chat") $("chat-list").scrollTop = $("chat-list").scrollHeight;
});
// The last thing that went wrong is old news once they try again.
$("panel-quiz").addEventListener("click", () => ($("quiz-status").hidden = true));

function openPoll(pollId) {
  showTalk("tab-quiz");
  if (!pollSection.reveal(pollId)) showMessage("quiz-status", "That poll or question has been cleared.");
}

$("poll-start").addEventListener("click", () => polls.openForm());

const renderPollScreen = attachPollScreen($("poll-screen"));

function applyPolls(list) {
  polls.update(list);
  pollSection.update(list);
  renderPollScreen(list);
  $("quiz-open-badge").hidden = !polls.hasOpenPoll();
  // One at a time, apart from an open quiz: the button comes back once it closes.
  $("poll-start").hidden = !polls.canAsk();
}

const renderBanterReview = attachBanterReview({ reported: $("reported-lines"), retired: $("retired-lines"), status: $("banter-review-status"), badge: $("banter-review-badge") });

const renderChat = attachChat({
  list: $("chat-list"),
  empty: $("chat-empty"),
  form: $("chat-form"),
  input: $("chat-input"),
  status: $("chat-status"),
  postUrl: "/api/host/chat",
  mySeatId: () => HOST_SEAT_ID,
  deleteUrl: (id) => `/api/host/chat/${encodeURIComponent(id)}`,
  didntGetUrl: (id) => `/api/host/banter/${encodeURIComponent(id)}/retire`,
  didntGetLabel: "Retire",
  people: () => room?.online ?? [],
  renderPoll: (message) => polls.renderPollMessage(message),
});
let seenMessageIds = new Set();
// Matches the chat-float animation in player.css.
const CHAT_FLOAT_MS = 7000;

// New guest messages also float over the video, so the room sees them on the big screen.
function applyChat(messages, { announce }) {
  renderChat(messages);
  if (announce) {
    for (const message of messages) {
      if (!seenMessageIds.has(message.id) && floatsOverVideo(message)) showChatFloat(message);
    }
  }
  seenMessageIds = new Set(messages.map((message) => message.id));
}

// The host's own messages don't, but banter does. A poll has its own panel there.
function floatsOverVideo({ kind, seatId }) {
  return kind === "banter" || (seatId !== HOST_SEAT_ID && kind !== "poll" && kind !== "quiz");
}

function showChatFloat(message) {
  const float = document.createElement("div");
  if (message.kind === "shout-out" || message.kind === "banter") {
    float.className = "chat-float is-shout-out";
    float.append(Object.assign(document.createElement("span"), { className: "chat-float-text" }));
    float.lastChild.append(...shoutOutParts(message));
    $("chat-layer").append(float);
    setTimeout(() => float.remove(), CHAT_FLOAT_MS);
    return;
  }
  float.className = isEmojiOnly(message.text) ? "chat-float is-emoji" : "chat-float";
  float.append(
    Object.assign(document.createElement("span"), { className: `chat-float-name ${nameTone(message.seatId)}`, textContent: message.name }),
    Object.assign(document.createElement("span"), { className: "chat-float-text" }),
  );
  float.lastChild.append(...renderMentionParts(mentionParts(message.text, knownPeople(room?.online ?? [], [message]))));
  $("chat-layer").append(float);
  // Removed on a timer rather than animationend, which doesn't fire in a background tab.
  setTimeout(() => float.remove(), CHAT_FLOAT_MS);
}

// Guests' requests; pausing or resuming from the strip is the same as pressing Pause here.
const renderAsks = attachAsks($("asks"), { act: () => $("play-pause").click() });
