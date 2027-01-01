import { attachSearch } from "./search.js";
import { attachThemeToggle } from "./theme-toggle.js";
import { attachChat, nameTone, unseenMention } from "./chat.js";
import { attachPollSection } from "./poll-section.js";
import { attachPolls } from "./polls.js";
import { setServerTime } from "./quiz-clock.js";
import { badgeMarks } from "./badges.js";
import { attachCohostPanel } from "./cohost.js";
import { displayTitle } from "./titles.js";
import { formatTime } from "./format-time.js";
import { createUndoableRemoval } from "./undo.js";
import { renderKeyed } from "./keyed-list.js";
import { groupByRound, hasRounds, LATER } from "./rounds.js";
import { describeTurn } from "./turn.js";
import { attachRoomViews } from "./room-views.js";
import { attachSideFold, keepOneOpen } from "./side-fold.js";
import { attachQueueShelves } from "./queue-shelves.js";
import { attachRecordShelf } from "./record-shelf.js";
import { spine } from "./spine.js";
import { attachPositionMoves, positionInput } from "./move-position.js";
import { attachSwapButtons, swapButton } from "./swap-button.js";
import { attachHistory } from "./history.js";
import { attachCopyLinkButton, downloadInviteCard, fetchInvite, formatCode } from "./invite.js";

const CLOSE_TAKEN_OVER = 4001;
// Shared with join.js: the name this device last joined as, to pre-fill next time.
const REMEMBERED_NAME_KEY = "jammingtunes.name";
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 8000;

const statusEl = document.getElementById("status");
const statusLabel = document.getElementById("status-label");
const guestName = document.getElementById("guest-name");
const turnBanner = document.getElementById("turn");
const turnTitle = document.getElementById("turn-title");
const turnDetail = document.getElementById("turn-detail");
const movedOverlay = document.getElementById("moved");
const tracksEl = document.getElementById("tracks");
const trackCount = document.getElementById("track-count");
const foldedQueueSummary = document.getElementById("fold-queue-summary");
const rearrangeToggle = document.getElementById("rearrange");
const addForm = document.getElementById("add-form");
const linkInput = document.getElementById("link");
const addButton = addForm.querySelector(".add-button");
const addMessage = document.getElementById("add-message");
const queueMessage = document.getElementById("queue-message");
const laterToggle = document.getElementById("later-toggle");
const nowCard = document.getElementById("now");
const nowState = document.getElementById("now-state");
const nowArt = document.getElementById("now-art");
const nowTitle = document.getElementById("now-title");
const nowMeta = document.getElementById("now-meta");
const nowProgress = document.getElementById("now-progress");
const nowTimes = document.getElementById("now-times");
const nowPosition = document.getElementById("now-position");
const nowDuration = document.getElementById("now-duration");

const STATUS_LABELS = { connecting: "Connecting", live: "Live", reconnecting: "Reconnecting", moved: "Seat moved" };

const NOW_STATE_LABELS = { playing: "Playing", paused: "Paused", "needs-host": "On YouTube" };

let mySeatId = null;
// An active co-host manages every song and can delete chat, through the host's routes.
let amCohost = false;
// A co-host sees controls on every song only while rearranging; otherwise the queue reads like a guest's.
let rearranging = false;
// Progress arrives every few seconds; between reports we advance it locally from when it arrived,
// using this device's clock only, so clock differences between devices don't matter.
let nowPlaying = null;
let nowReceivedAt = 0;
let reconnectAttempts = 0;
// The "kicked" message is the source of truth; close codes aren't reliably preserved
// by every runtime, and reconnecting after a take-over would steal the seat right back.
let seatMoved = false;
let seatRevoked = false;

function setStatus(state) {
  statusEl.dataset.state = state;
  statusLabel.textContent = STATUS_LABELS[state];
}

// --- Room rendering --------------------------------------------------------

let queuedVideoIds = new Set();
const renderHistory = attachHistory({
  section: document.getElementById("history"),
  list: document.getElementById("history-list"),
  count: document.getElementById("history-count"),
  form: document.getElementById("add-form"),
  input: document.getElementById("link"),
  renderSong: ({ played, time, meta, again }) =>
    spine({
      className: "played",
      videoId: played.videoId,
      title: displayTitle(played.title),
      fullTitle: played.title,
      note: `${played.addedBy.name}, ${time}`,
      control: again,
      details: [meta],
    }),
  onRender: (songs) => {
    shelves.setCount("history", songs);
    playedShelf.refresh();
  },
});
let lastRoom = null;
// How many songs this person has saved: a song of theirs in Up next can swap with the first one.
let mySavedSongs = 0;
const quizStatus = document.getElementById("quiz-status");
const quizOpenBadge = document.getElementById("quiz-open-badge");
const pollStart = document.getElementById("poll-start");
const polls = attachPolls({
  startUrl: "/api/poll",
  voteUrl: (id) => `/api/poll/${encodeURIComponent(id)}/vote`,
  nextUrl: (id) => `/api/poll/${encodeURIComponent(id)}/next`,
  closeUrl: (id) => `/api/host/poll/${encodeURIComponent(id)}/close`,
  linkBase: () => location.origin,
  mySeatId: () => mySeatId,
  onError: (message) => showQuizStatus(message, "error"),
  onOpen: openPoll,
});
const pollSection = attachPollSection({
  openList: document.getElementById("quiz-open"),
  earlier: document.getElementById("quiz-earlier"),
  earlierList: document.getElementById("quiz-earlier-list"),
  empty: document.getElementById("quiz-empty"),
  onNext: polls.showNext,
  canClose: () => amCohost,
});
pollStart.addEventListener("click", () => polls.openForm());
attachThemeToggle(document.getElementById("theme-toggle"));
// The last thing that went wrong is old news once they try again.
document.getElementById("quiz").addEventListener("click", () => (quizStatus.hidden = true));

function showQuizStatus(text, tone = "") {
  quizStatus.textContent = text;
  quizStatus.dataset.tone = tone;
  quizStatus.hidden = false;
}

function openPoll(pollId) {
  views.show("quiz");
  if (!pollSection.reveal(pollId)) showQuizStatus("That poll or question has been cleared.");
}

let lastPolls = [];
// The open polls this person has had on screen, so the dot doesn't come back with every vote.
const seenPollIds = new Set();
function showPolls(list) {
  const openBefore = new Set(lastPolls.filter((poll) => !poll.closed).map((poll) => poll.id));
  lastPolls = list;
  polls.update(list);
  pollSection.update(list);
  const open = list.filter((poll) => !poll.closed);
  quizOpenBadge.hidden = open.length === 0;
  // What went wrong with the last poll says nothing about a new one.
  if (open.some((poll) => !openBefore.has(poll.id))) quizStatus.hidden = true;
  if (views.isShown("quiz")) markPollsSeen();
  views.setUnread("quiz", open.some((poll) => poll.canVote && poll.myVote === null && !seenPollIds.has(poll.id)));
  renderPollStart();
}

function markPollsSeen() {
  for (const poll of lastPolls) if (!poll.closed) seenPollIds.add(poll.id);
}

// Opened from a link to a poll: shown once, as soon as the polls have arrived.
let linkedPollId = new URLSearchParams(location.hash.slice(1)).get("poll");

function showLinkedPoll() {
  if (!linkedPollId) return;
  openPoll(linkedPollId);
  linkedPollId = null;
  history.replaceState(null, "", location.pathname);
}

// Guests may start a poll or question when the host allows it; co-hosts always can. One is open at a time, apart from an open quiz.
function renderPollStart() {
  pollStart.hidden = !(lastRoom?.guestPolls || amCohost) || !polls.canAsk();
}

const chatList = document.getElementById("chat-list");
const roomPage = document.querySelector(".room");
// Matches the three-column layout in room.css.
const THREE_COLUMNS = "(min-width: 1100px)";
const queueColumn = { column: document.getElementById("queue-side"), paged: window.matchMedia(THREE_COLUMNS) };
const upNextShelf = attachRecordShelf({
  ...queueColumn,
  list: tracksEl,
  pager: document.getElementById("tracks-pager"),
  // Rearranging needs every song in reach.
  showsAll: () => rearranging,
});
const savedShelf = attachRecordShelf({
  ...queueColumn,
  list: document.getElementById("saved-tracks"),
  pager: document.getElementById("saved-pager"),
});
const playedShelf = attachRecordShelf({
  ...queueColumn,
  list: document.getElementById("history-list"),
  pager: document.getElementById("history-pager"),
});
const shelves = attachQueueShelves({
  ...queueColumn,
  nav: document.getElementById("shelves"),
  played: document.getElementById("history"),
  onShow: (shown) => ({ up: upNextShelf, saved: savedShelf, history: playedShelf })[shown].refresh(),
});
const attachFold = (side) =>
  attachSideFold({
    button: document.getElementById(`fold-${side}`),
    page: roomPage,
    side,
    wideScreen: THREE_COLUMNS,
    storageKey: `jammingtunes.${side}Folded`,
    onChange: onFoldChange,
  });
const songFold = attachFold("song");
const queueFold = attachFold("queue");
const talkFold = attachFold("talk");
function onFoldChange() {
  keepOneOpen([songFold, queueFold, talkFold], queueFold);
  views.refresh();
}
const views = attachRoomViews(document.getElementById("room-nav"), document.getElementById("side-switch"), roomPage, talkFold, (view) => {
  // An answer to something done in one tab is stale by the time another opens.
  addMessage.hidden = true;
  queueMessage.hidden = true;
  quizStatus.hidden = true;
  if (view === "quiz") markPollsSeen();
  if (view !== "chat") return;
  // A hidden list can't be scrolled, so catch up with the newest message now.
  chatList.scrollTop = chatList.scrollHeight;
  renderChat(lastChat);
});
keepOneOpen([songFold, queueFold, talkFold], queueFold);

const renderChat = attachChat({
  list: chatList,
  empty: document.getElementById("chat-empty"),
  form: document.getElementById("chat-form"),
  input: document.getElementById("chat-input"),
  status: document.getElementById("chat-status"),
  postUrl: "/api/chat",
  mySeatId: () => mySeatId,
  deleteUrl: (id) => `/api/host/chat/${encodeURIComponent(id)}`,
  canDelete: () => amCohost,
  didntGetUrl: (id) => `/api/banter/${encodeURIComponent(id)}/report`,
  people: () => lastRoom?.online ?? [],
  // A link to a poll goes to the poll; a new mention waits for the next visit.
  showNewMention: !linkedPollId,
  isVisible: () => views.isShown("chat"),
  renderPoll: (message) => polls.renderPollMessage(message),
});
let lastChat = [];
let chatLoaded = false;
function showChat(messages) {
  const newestSeen = lastChat.at(-1)?.at ?? 0;
  // Shout-outs come with every few songs; a dot for each would soon mean nothing. A new poll puts
  // its dot on Quiz instead.
  const hasNews = messages.some((message) => message.at > newestSeen && message.seatId !== mySeatId && !["shout-out", "banter", "poll", "quiz"].includes(message.kind));
  lastChat = messages;
  renderChat(messages);
  // Opening the page isn't news, unless someone mentioned you while you were away.
  if (chatLoaded ? hasNews : unseenMention(chatList)) views.setUnread("chat", true);
  chatLoaded = true;
}
// Requests already known about, so only a new one puts a dot on My turn.
let knownNeeds = new Set();
const cohostPanel = attachCohostPanel({
  onNeeds: (needs) => {
    if (needs.length === 0) views.setUnread("turn", false);
    else if (needs.some((id) => !knownNeeds.has(id))) views.setUnread("turn", true);
    knownNeeds = new Set(needs);
  },
});
const removal = createUndoableRemoval({
  deleteUrl: (trackId) => `${queueBase(trackId)}/${encodeURIComponent(trackId)}`,
  onChange: () => lastRoom && renderRoom(lastRoom),
  onError: (message) => showAddMessage(message, "error"),
});

function renderRoom(serverRoom) {
  lastRoom = serverRoom;
  const wasCohost = amCohost;
  amCohost = cohostPanel.render(serverRoom, mySeatId);
  document.getElementById("host-link").hidden = !(serverRoom.hosts ?? []).includes(mySeatId);
  if (amCohost !== wasCohost) {
    views.setAvailable("people", amCohost);
    renderChat(lastChat);
    pollSection.update(lastPolls);
  }
  renderPollStart();
  if (!amCohost) rearranging = false;
  rearrangeToggle.hidden = !amCohost || serverRoom.queue.length < 2;
  if (rearrangeToggle.hidden) rearranging = false;
  rearrangeToggle.setAttribute("aria-pressed", String(rearranging));
  rearrangeToggle.textContent = rearranging ? "Done" : "Rearrange";
  // Songs waiting behind an Undo are already gone as far as this guest is concerned.
  const room = { ...serverRoom, queue: serverRoom.queue.filter((track) => !removal.isPending(track.id)) };
  queuedVideoIds = new Set([...room.queue.map((track) => track.videoId), ...(room.nowPlaying ? [room.nowPlaying.track.videoId] : [])]);
  renderHistory(room.history ?? [], queuedVideoIds, room.nowPlaying?.track.videoId ?? null);
  renderQueueOrderChip(room.queueOrder ?? "fair");
  renderQueue(room);
  renderNowPlaying(room.nowPlaying, room.badges ?? {});
  renderLyrics(room.lyrics ?? null);
  renderTurn(room);
  renderSkipVote(room);
  renderAskHost(room);
  renderOnline(room.online ?? [], room.badges ?? {});
  renderReactions(room.reactions ?? {});
  renderSharing(room.sharedQr);
}

function renderNowPlaying(now, badges = {}) {
  document.getElementById("reactions").hidden = !now;
  nowPlaying = now;
  nowReceivedAt = performance.now();
  nowCard.dataset.status = now?.status ?? "idle";
  nowCard.dataset.mine = String(Boolean(now && mySeatId && now.track.addedBy.seatId === mySeatId));
  nowState.textContent = now ? NOW_STATE_LABELS[now.status] : "Idle";

  if (!now) {
    nowArt.hidden = true;
    nowTitle.textContent = "Silence, for now.";
    nowMeta.textContent = "Add a track below to start the side.";
    tickProgress();
    return;
  }

  nowArt.hidden = false;
  nowArt.src = `https://i.ytimg.com/vi/${encodeURIComponent(now.track.videoId)}/mqdefault.jpg`;
  nowTitle.textContent = displayTitle(now.track.title);
  nowTitle.title = now.track.title;
  const addedBy = now.track.addedBy.seatId === mySeatId ? "you" : now.track.addedBy.name;
  nowMeta.textContent =
    now.status === "needs-host"
      ? `Playing on YouTube from the host · added by ${addedBy}`
      : `${now.track.channel} · added by ${addedBy}`;
  nowMeta.append(...badgeMarks(badges[now.track.addedBy.seatId]));
  tickProgress();
}

// Position ticks arrive every few seconds without the rest of the room, so nothing else redraws.
function applyProgress({ trackId, status, positionSeconds, durationSeconds }) {
  if (nowPlaying?.track.id !== trackId) return;
  nowPlaying = { ...nowPlaying, status, positionSeconds, durationSeconds };
  nowReceivedAt = performance.now();
  tickProgress();
}

// Where the deck is in the song now: its last report plus the time since, while playing.
function playingPosition() {
  if (!nowPlaying || nowPlaying.durationSeconds <= 0 || nowPlaying.status === "needs-host") return null;
  const elapsed = nowPlaying.status === "playing" ? (performance.now() - nowReceivedAt) / 1000 : 0;
  return Math.min(nowPlaying.positionSeconds + elapsed, nowPlaying.durationSeconds);
}

function tickProgress() {
  const position = playingPosition();
  if (position === null) {
    nowProgress.style.width = "0%";
    nowTimes.hidden = true;
    return;
  }
  nowProgress.style.width = `${(position / nowPlaying.durationSeconds) * 100}%`;
  nowPosition.textContent = formatTime(position);
  nowDuration.textContent = formatTime(nowPlaying.durationSeconds);
  nowTimes.hidden = false;
}

const QUEUE_ORDER_CHIPS = { fair: "Taking turns", vote: "Votes within turns", top: "Most votes first", open: "First come, first served" };
const VOTE_ORDERS = new Set(["vote", "top"]);

function renderQueueOrderChip(order) {
  const chip = document.getElementById("queue-order-chip");
  chip.textContent = QUEUE_ORDER_CHIPS[order] ?? QUEUE_ORDER_CHIPS.fair;
  chip.hidden = false;
  document.getElementById("fair-note").hidden = !hasRounds(order);
}

function renderQueue({ queue, badges = {}, queueOrder: order = "fair", nowPlaying: playing }) {
  // The songs this person can move, in order: a rearranging co-host's is the whole queue, otherwise
  // their own, except while voting, when the room's votes set the order.
  const movable = queue
    .filter((track) => rearranging || (!VOTE_ORDERS.has(order) && track.addedBy.seatId === mySeatId))
    .map((track) => track.id);
  const positions = new Map(queue.map((track, index) => [track.id, index]));
  const rows = groupByRound(queue, playing?.track.addedBy.seatId ?? null, order).flatMap(({ title, tracks }) => [
    ...(title ? [{ heading: title }] : []),
    ...tracks.map((track) => ({ track, index: positions.get(track.id), later: title === LATER })),
  ]);
  renderKeyed(tracksEl, rows, {
    key: ({ heading, track }) => heading ?? track.id,
    signature: ({ heading, track, index, later }) => heading ?? [track, index, later, movable.indexOf(track.id), movable.length, rearranging, mySeatId, badges[track.addedBy.seatId], order, mySavedSongs > 0],
    render: ({ heading, track, later }) => {
      const item = heading ? renderRoundHeading(heading) : renderTrack(track, movable, badges[track.addedBy.seatId], order);
      item.classList.toggle("is-later", later === true || heading === LATER);
      return item;
    },
  });
  renderLaterToggle(rows.filter((row) => row.later).length);
  shelves.setCount("up", queue.length);
  upNextShelf.refresh();
  trackCount.textContent = queue.length === 1 ? "1 track" : `${queue.length} tracks`;
  foldedQueueSummary.textContent = queue.length === 0 ? "Nothing queued yet" : `${trackCount.textContent} · Next: ${displayTitle(queue[0].title)}`;
}

// On a phone, songs more than a round away stay folded until asked for (see .is-later in room.css).
let laterOpen = false;
function renderLaterToggle(count) {
  laterToggle.hidden = count === 0 || rearranging;
  // Rearranging needs every song in reach.
  tracksEl.dataset.rearranging = String(rearranging);
  tracksEl.dataset.later = laterOpen || rearranging ? "open" : "folded";
  laterToggle.setAttribute("aria-expanded", String(laterOpen));
  laterToggle.textContent = laterOpen ? "Show fewer songs" : `Show ${count} later ${count === 1 ? "song" : "songs"}`;
}

laterToggle.addEventListener("click", () => {
  laterOpen = !laterOpen;
  if (lastRoom) renderRoom(lastRoom);
});

function renderRoundHeading(title) {
  const item = element("li", "round-heading");
  item.append(element("h3", "", title));
  return item;
}

function renderTrack(track, movable, ownerBadges, order) {
  const isMine = track.addedBy.seatId === mySeatId;
  const voting = VOTE_ORDERS.has(order);
  const ownerName = isMine ? "you" : track.addedBy.name;
  const meta = element("p", "track-meta", track.channel);
  const owner = element("span", "track-owner", "added by ");
  owner.append(element("span", "track-owner-name", ownerName), ...badgeMarks(ownerBadges));
  meta.append(owner);
  if (track.pinned && voting) meta.append(element("span", "track-pinned", "pinned by the host"));
  return spine({
    className: isMine ? "is-mine" : "",
    videoId: track.videoId,
    title: displayTitle(track.title),
    fullTitle: track.title,
    note: ownerName,
    control: voting ? voteControl(track, isMine) : null,
    details: isMine || rearranging ? [meta, trackActions(track, movable, isMine)] : [meta],
  });
}

function trackActions(track, movable, isMine) {
  const remove = element("button", "track-remove", "Remove");
  remove.type = "button";
  remove.dataset.trackId = track.id;
  remove.setAttribute("aria-label", `Remove ${track.title}`);
  const position = movable.indexOf(track.id);
  const actions = element("div", "track-actions");
  // While voting is on, a guest's own songs aren't movable: the votes set the order.
  if (position !== -1) {
    actions.append(
      moveButton(track, "up", position === 0),
      positionInput({ id: track.id, position: position + 1, total: movable.length, label: `Position of ${track.title}` }),
      moveButton(track, "down", position === movable.length - 1),
    );
  }
  if (isMine && mySavedSongs > 0) {
    actions.append(swapButton({ id: track.id, text: "Later", label: `Swap ${track.title} with your next saved song`, className: "track-remove" }));
  }
  actions.append(remove);
  return actions;
}

// --- Lyrics: open in the now-playing card unless this guest folded them. Timed lines follow the song; plain ones just scroll. ---

const LYRICS_TICK_MS = 250;
const lyricsSection = document.getElementById("lyrics");
const lyricsList = document.getElementById("lyrics-lines");
const LYRICS_FOLDED_KEY = "jammingtunes.lyricsFolded";
if (localStorage.getItem(LYRICS_FOLDED_KEY) === "true") lyricsSection.open = false;
lyricsSection.addEventListener("toggle", () => localStorage.setItem(LYRICS_FOLDED_KEY, String(!lyricsSection.open)));
let shownLyrics = null;
let currentLyric = -1;

function renderLyrics(lyrics) {
  lyricsSection.hidden = !lyrics;
  const key = lyrics ? `${lyrics.trackId}:${lyrics.kind}` : null;
  if (key === (shownLyrics ? `${shownLyrics.trackId}:${shownLyrics.kind}` : null)) return;
  shownLyrics = lyrics;
  currentLyric = -1;
  if (!lyrics) return lyricsList.replaceChildren();
  document.getElementById("lyrics-kind").textContent = lyrics.kind === "synced" ? "in time" : "not timed";
  lyricsList.dataset.kind = lyrics.kind;
  lyricsList.replaceChildren(
    ...lyrics.lines.map((line) => element("li", "lyrics-line", (typeof line === "string" ? line : line.text) || "\u00a0")),
  );
  lyricsList.scrollTop = 0;
}

// Highlights the line being sung and keeps it in the middle of the list, without moving the page.
function followLyrics() {
  if (shownLyrics?.kind !== "synced" || !lyricsSection.open) return;
  const position = playingPosition();
  if (position === null) return;
  let index = -1;
  for (let i = 0; i < shownLyrics.lines.length && shownLyrics.lines[i].at <= position; i++) index = i;
  if (index === currentLyric) return;
  lyricsList.children[currentLyric]?.removeAttribute("aria-current");
  currentLyric = index;
  const line = lyricsList.children[index];
  if (!line) return;
  line.setAttribute("aria-current", "true");
  lyricsList.scrollTop = line.offsetTop - (lyricsList.clientHeight - line.offsetHeight) / 2;
}

// Your own songs show their votes; anyone else's can be voted up, and tapped again to take it back.
function voteControl(track, isMine) {
  const votes = track.votes?.length ?? 0;
  const voted = Boolean(mySeatId && track.votes?.includes(mySeatId));
  const control = element(isMine ? "span" : "button", isMine ? "track-vote is-mine" : "track-vote");
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", "M8 3.5 13 10H3z");
  icon.append(shape);
  control.append(icon, element("span", "track-vote-count", String(votes)));
  if (isMine) {
    control.setAttribute("aria-label", `${votes === 1 ? "1 vote" : `${votes} votes`} for your song`);
    return control;
  }
  control.type = "button";
  control.dataset.vote = track.id;
  control.setAttribute("aria-pressed", String(voted));
  control.setAttribute("aria-label", `${voted ? "Take back your vote for" : "Vote for"} ${track.title}, ${votes === 1 ? "1 vote" : `${votes} votes`}`);
  return control;
}

async function voteForTrack(event) {
  const button = event.target.closest("button[data-vote]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`/api/queue/${encodeURIComponent(button.dataset.vote)}/vote`, { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) showAddMessage(body?.error ?? "That vote didn't count. Try again.", "error");
    else if (body?.heldByTurns) showAddMessage("Counted. It can't pass songs from an earlier turn.");
  } catch (error) {
    console.error(error);
    showAddMessage("That vote didn't count. Check your connection.", "error");
  } finally {
    button.disabled = false;
  }
}

// Your own songs use the guest routes; a co-host managing someone else's uses the host's.
function queueBase(trackId) {
  const track = lastRoom?.queue.find((t) => t.id === trackId);
  return rearranging || track?.addedBy.seatId !== mySeatId ? "/api/host/queue" : "/api/queue";
}

// A guest swaps with their previous or next song; a co-host moves it one place in the queue.
function moveButton(track, direction, atEnd) {
  const button = element("button", "track-move", direction === "up" ? "↑" : "↓");
  button.type = "button";
  button.disabled = atEnd;
  button.dataset.moveId = track.id;
  button.dataset.direction = direction;
  button.setAttribute("aria-label", `Play ${track.title} ${direction === "up" ? "earlier" : "later"}`);
  return button;
}

async function moveOwnTrack(event) {
  const button = event.target.closest("button[data-move-id]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch(`${queueBase(button.dataset.moveId)}/${encodeURIComponent(button.dataset.moveId)}/move`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ direction: button.dataset.direction }),
    });
    if (!response.ok) {
      showAddMessage((await response.json().catch(() => null))?.error ?? "Couldn't move that song.", "error");
      button.disabled = false;
    }
  } catch (error) {
    console.error(error);
    showAddMessage("Couldn't reach the host to move that song.", "error");
    button.disabled = false;
  }
}

// --- Saved for later (songs past your queue cap; private to this person) ---

const savedSection = document.getElementById("saved");
const savedTracksEl = document.getElementById("saved-tracks");
const savedCount = document.getElementById("saved-count");

function renderSaved(saved) {
  const hadSaved = mySavedSongs > 0;
  mySavedSongs = saved.length;
  if (lastRoom && hadSaved !== mySavedSongs > 0) {
    renderQueue({ ...lastRoom, queue: lastRoom.queue.filter((track) => !removal.isPending(track.id)) });
  }
  savedSection.hidden = saved.length === 0;
  savedCount.textContent = saved.length === 1 ? "1 song" : `${saved.length} songs`;
  renderKeyed(savedTracksEl, saved, {
    key: (track) => track.id,
    signature: (track, index) => [track, index, saved.length],
    render: (track, index) => renderSavedTrack(track, index, saved.length),
  });
  shelves.setCount("saved", saved.length);
  savedShelf.refresh();
}

function renderSavedTrack(track, index, total) {
  const remove = element("button", "track-remove", "Remove");
  remove.type = "button";
  remove.dataset.savedRemove = track.id;
  remove.setAttribute("aria-label", `Remove ${track.title} from saved for later`);
  const actions = element("div", "track-actions");
  actions.append(
    savedMoveButton(track, "up", index === 0),
    positionInput({ id: track.id, position: index + 1, total, label: `Position of ${track.title} in saved for later` }),
    savedMoveButton(track, "down", index === total - 1),
    swapButton({ id: track.id, text: "Play sooner", label: `Play sooner: swap ${track.title} into Up next for your last song there`, className: "track-remove" }),
    remove,
  );
  return spine({
    className: "saved-track",
    videoId: track.videoId,
    title: displayTitle(track.title),
    fullTitle: track.title,
    note: index === 0 ? "goes in next" : "",
    details: [element("p", "track-meta", track.channel), actions],
  });
}

function savedMoveButton(track, direction, atEnd) {
  const button = element("button", "track-move", direction === "up" ? "↑" : "↓");
  button.type = "button";
  button.disabled = atEnd;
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
    const response = await fetch(`/api/saved/${encodeURIComponent(id)}${isMove ? "/move" : ""}`, {
      method: isMove ? "POST" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: isMove ? JSON.stringify({ direction: button.dataset.direction }) : undefined,
    });
    if (!response.ok) {
      showAddMessage((await response.json().catch(() => null))?.error ?? "Couldn't change your saved songs.", "error");
      button.disabled = false;
    }
  } catch (error) {
    console.error(error);
    showAddMessage("Couldn't reach the host to change your saved songs.", "error");
    button.disabled = false;
  }
}

savedTracksEl.addEventListener("click", changeSaved);
attachSwapButtons(savedTracksEl, (id) => `/api/saved/${encodeURIComponent(id)}/to-queue`, (message) => showAddMessage(message, "error"));
attachPositionMoves(savedTracksEl, (id) => `/api/saved/${encodeURIComponent(id)}/move`, (message) => showAddMessage(message, "error"));

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// --- Adding and removing ---------------------------------------------------

// Shown under the add box, and on a phone's Queue tab, where the add box is out of sight.
function showAddMessage(text, tone = "info") {
  for (const message of [addMessage, queueMessage]) {
    message.textContent = text;
    message.dataset.tone = tone;
    message.hidden = false;
  }
}

async function addTrack(event) {
  event.preventDefault();
  const link = linkInput.value.trim();
  if (!link) return linkInput.focus();

  addButton.disabled = true;
  showAddMessage("Checking with YouTube…");
  try {
    const response = await fetch("/api/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link }),
    });
    const body = await response.json();
    if (!response.ok) {
      showAddMessage(body.error, "error");
      return;
    }
    linkInput.value = "";
    if (body.saved) {
      showAddMessage(`Saved “${displayTitle(body.saved.title)}” for later. It joins Up next when one of yours has played.`);
    } else {
      showAddMessage(`Added “${displayTitle(body.track.title)}”. ${addsLeftText(body.remainingAdds)}`);
    }
  } catch {
    showAddMessage("Couldn't reach the host. Check you're on the same Wi-Fi.", "error");
  } finally {
    addButton.disabled = false;
  }
}

async function addPlaylist(link) {
  addButton.disabled = true;
  showAddMessage("Adding the songs…");
  try {
    const response = await fetch("/api/queue/playlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link }),
    });
    const body = await response.json();
    if (!response.ok) return showAddMessage(body.error, "error");
    linkInput.value = "";
    showAddMessage(body.message);
  } catch (error) {
    console.error(error);
    showAddMessage("Couldn't reach the host. Check you're on the same Wi-Fi.", "error");
  } finally {
    addButton.disabled = false;
  }
}

function removeTrack(event) {
  const button = event.target.closest(".track-remove");
  if (!button) return;
  const track = lastRoom?.queue.find((t) => t.id === button.dataset.trackId);
  if (track) removal.remove(track.id, displayTitle(track.title));
}

// --- Connection ------------------------------------------------------------

function handleMessage(event) {
  let message;
  try {
    message = JSON.parse(event.data);
  } catch {
    console.warn("Ignoring non-JSON message from server:", event.data);
    return;
  }

  if (message.type === "welcome") {
    mySeatId = message.seatId;
    guestName.textContent = message.name;
    rememberName(message.name);
    reconnectAttempts = 0;
    setStatus("live");
    renderRoom(message.room);
    showChat(message.chat ?? []);
  } else if (message.type === "chat") {
    showChat(message.messages);
  } else if (message.type === "progress") {
    applyProgress(message);
  } else if (message.type === "people") {
    cohostPanel.renderPeople(message.people);
  } else if (message.type === "asks") {
    cohostPanel.renderAsks(message.asks);
  } else if (message.type === "room") {
    renderRoom(message.room);
  } else if (message.type === "polls") {
    setServerTime(message.now);
    showPolls(message.polls);
    showLinkedPoll();
  } else if (message.type === "saved") {
    renderSaved(message.saved);
  } else if (message.type === "saved-removed-by-host") {
    showAddMessage(`The host removed “${displayTitle(message.title)}” from your saved songs.`);
  } else if (message.type === "saved-dropped") {
    showAddMessage(`“${displayTitle(message.title)}” came off your saved list: someone else queued it first.`);
  } else if (message.type === "renamed") {
    guestName.textContent = message.name;
    rememberName(message.name);
  } else if (message.type === "kicked" && (message.reason === "session-ended" || message.reason === "removed")) {
    seatMoved = true;
    leaveRoom(message.reason === "removed" ? "removed" : "ended");
  } else if (message.type === "kicked" && message.reason === "revoked") {
    showRevoked();
  } else if (message.type === "kicked") {
    showMoved();
  }
}

function showMoved() {
  seatMoved = true;
  setStatus("moved");
  movedOverlay.hidden = false;
  document.getElementById("take-back").focus();
}

// The host revoked this person's invite: there is no seat to take back, so the only way is out.
function showRevoked() {
  seatMoved = true;
  setStatus("moved");
  document.getElementById("moved-title").textContent = "The host removed your invite.";
  document.getElementById("moved-body").textContent = "Ask the host for a new one, or join with the session code.";
  const action = document.getElementById("take-back");
  action.textContent = "Back to the start";
  seatRevoked = true;
  movedOverlay.hidden = false;
  action.focus();
}

function connect() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${location.host}/ws`);

  socket.addEventListener("message", handleMessage);
  socket.addEventListener("close", async (event) => {
    if (seatMoved || event.code === CLOSE_TAKEN_OVER) return showMoved();
    if (!(await stillSeated())) return leaveRoom();
    scheduleReconnect();
  });
}

function scheduleReconnect() {
  setStatus("reconnecting");
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** reconnectAttempts, RECONNECT_MAX_MS);
  reconnectAttempts += 1;
  setTimeout(connect, delay);
}

// A dropped socket is either a network blip (retry) or a lost seat, e.g. the host restarted
// and the cookie no longer matches anyone (go back to the join screen).
async function stillSeated() {
  try {
    const response = await fetch("/api/me");
    return response.ok;
  } catch {
    return true;
  }
}

document.getElementById("take-back").addEventListener("click", () => {
  if (seatRevoked) return location.replace("/");
  seatMoved = false;
  movedOverlay.hidden = true;
  setStatus("connecting");
  connect();
});

// --- Invite (shared QR, only while the host allows sharing) -----------------

const inviteOpen = document.getElementById("invite-open");
const inviteDialog = document.getElementById("invite");
const inviteDownload = document.getElementById("invite-download");
const inviteError = document.getElementById("invite-error");
let invite = null;

function renderSharing(enabled) {
  inviteOpen.hidden = !enabled;
  if (!enabled && inviteDialog.open) inviteDialog.close();
}

async function openInvite() {
  inviteError.hidden = true;
  inviteDialog.showModal();
  try {
    invite = await fetchInvite();
    document.getElementById("invite-qr").innerHTML = invite.qrSvg; // server-generated SVG, no user input
    document.getElementById("invite-code").textContent = formatCode(invite.accessCode);
    document.getElementById("invite-link").textContent = invite.link.replace(/#.*$/, "");
  } catch (error) {
    console.error(error);
    showInviteError("Couldn't load the invite. The host may have turned sharing off.");
  }
}

attachCopyLinkButton(document.getElementById("invite-copy"), () => invite?.link);

async function downloadInvite() {
  if (!invite) return;
  inviteDownload.disabled = true;
  try {
    await downloadInviteCard(invite);
  } catch (error) {
    console.error(error);
    showInviteError("Couldn't create the image. Take a screenshot of the QR instead.");
  } finally {
    inviteDownload.disabled = false;
  }
}

function showInviteError(message) {
  inviteError.textContent = message;
  inviteError.hidden = false;
}

inviteOpen.addEventListener("click", openInvite);
document.getElementById("invite-close").addEventListener("click", () => inviteDialog.close());
inviteDownload.addEventListener("click", downloadInvite);

// The seat no longer exists (new session, or expired): the join screen explains and pre-fills the name.
function leaveRoom(why = "ended") {
  // Keeps #poll, so someone who followed a poll link still gets there after joining.
  location.replace(`/?seat=${why}${location.hash}`);
}

// Storage can be unavailable (private mode, blocked storage); remembering is a convenience only.
function rememberName(name) {
  try {
    localStorage.setItem(REMEMBERED_NAME_KEY, name);
  } catch (error) {
    console.warn("Could not remember the name on this device:", error);
  }
}

// Checking in renews the 12-hour seat cookie, and catches a seat that no longer exists
// (expired, or the host started a new session) before the socket even tries.
async function checkIn() {
  if (!(await stillSeated())) leaveRoom();
}

attachSearch({ form: addForm, input: linkInput, queuedIds: () => queuedVideoIds, playlistUrl: "/api/playlist", addPlaylist });
addForm.addEventListener("submit", addTrack);
rearrangeToggle.addEventListener("click", () => {
  rearranging = !rearranging;
  if (lastRoom) renderRoom(lastRoom);
});
tracksEl.addEventListener("click", removeTrack);
tracksEl.addEventListener("click", moveOwnTrack);
attachSwapButtons(tracksEl, (id) => `/api/queue/${encodeURIComponent(id)}/to-saved`, (message) => showAddMessage(message, "error"));
attachPositionMoves(tracksEl, (id) => `${queueBase(id)}/${encodeURIComponent(id)}/move`, (message) => showAddMessage(message, "error"));
tracksEl.addEventListener("click", voteForTrack);
setInterval(followLyrics, LYRICS_TICK_MS);
setInterval(tickProgress, 1000);
checkIn();
connect();

// The fair queue is the point of the room, so each guest should see it working for them.
// Announced to screen readers, so it is only touched when the words change.
function renderTurn(room) {
  const turn = describeTurn(room, mySeatId);
  if (turnTitle.textContent === turn.title && turnDetail.textContent === turn.detail) return;
  turnBanner.dataset.state = turn.state;
  turnTitle.textContent = turn.title;
  turnDetail.textContent = turn.detail;
  // Restart the arrival animation so each change is noticed.
  turnBanner.classList.remove("is-new");
  void turnBanner.offsetWidth;
  turnBanner.classList.add("is-new");
}

// Matches the reaction-burst animation in room.css.
const REACTION_BURST_MS = 900;

// Reactions float across the deck for a moment. A tap sent too soon after the last is dropped
// by the host (429), which needs no message: the button's own pop already acknowledged it.
async function sendReaction(event) {
  const button = event.target.closest("button[data-reaction]");
  // One reaction per song: tapping the one you already gave does nothing.
  if (!button || button.getAttribute("aria-pressed") === "true") return;
  button.classList.remove("is-sent");
  void button.offsetWidth;
  button.classList.add("is-sent");
  floatFrom(button);
  // Shown straight away; the room update that follows brings the real count.
  for (const other of document.querySelectorAll("#reactions button[data-reaction]")) {
    other.setAttribute("aria-pressed", String(other === button));
  }
  try {
    const response = await fetch("/api/react", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reaction: button.dataset.reaction }),
    });
    if (!response.ok && response.status !== 429 && response.status !== 409) {
      console.error("Reaction failed with", response.status);
    }
  } catch (error) {
    console.error(error);
  }
}

document.getElementById("reactions").addEventListener("click", sendReaction);

// Voting the playing song off; everyone can vote, including whoever added it.
function renderSkipVote(room) {
  const box = document.getElementById("skip-vote");
  const now = room.nowPlaying;
  // A co-host can simply skip.
  box.hidden = !now || !mySeatId || amCohost;
  if (box.hidden) return;
  const { count, needed, voterIds } = room.skipVotes;
  const voted = voterIds.includes(mySeatId);
  const button = document.getElementById("skip-vote-button");
  button.disabled = voted;
  button.setAttribute("aria-pressed", String(voted));
  button.textContent = voted ? "You voted to skip" : "Vote to skip";
  document.getElementById("skip-vote-count").textContent =
    count > 0 ? `${count} of ${needed} votes` : `It takes ${needed} ${needed === 1 ? "vote" : "votes"} to skip`;
}

async function voteToSkip() {
  const button = document.getElementById("skip-vote-button");
  button.disabled = true;
  try {
    const response = await fetch("/api/skip-vote", { method: "POST" });
    if (!response.ok) {
      showAddMessage((await response.json().catch(() => null))?.error ?? "Couldn't vote right now.", "error");
      button.disabled = false;
    }
  } catch (error) {
    console.error(error);
    showAddMessage("Couldn't reach the host to vote.", "error");
    button.disabled = false;
  }
}

document.getElementById("skip-vote-button").addEventListener("click", voteToSkip);

// Everyone can have only a few songs waiting; say how many are left so the limit never comes
// as a surprise.
function addsLeftText(remaining) {
  if (remaining === 0) return "Anything more you add is saved for later.";
  return `You can add ${remaining} more ${remaining === 1 ? "song" : "songs"} for now.`;
}

// Counts for the playing song; a button stays pressed once you've used it on this song.
function renderReactions(tally) {
  for (const button of document.querySelectorAll("#reactions button[data-reaction]")) {
    const people = tally[button.dataset.reaction] ?? [];
    const count = people.length;
    button.querySelector(".reaction-count").textContent = count > 0 ? String(count) : "";
    button.setAttribute("aria-pressed", String(people.includes(mySeatId)));
    button.setAttribute("aria-label", count > 0 ? `${button.dataset.label}, ${count}` : button.dataset.label);
  }
}

// The same emoji rises from the button, so a tap visibly goes somewhere.
function floatFrom(button) {
  const float = Object.assign(document.createElement("span"), {
    className: "reaction-burst",
    textContent: button.dataset.emoji,
  });
  float.setAttribute("aria-hidden", "true");
  float.style.left = `${button.offsetLeft + button.offsetWidth / 2}px`;
  document.getElementById("reactions").append(float);
  setTimeout(() => float.remove(), REACTION_BURST_MS);
}

// Guests can't control the deck, but can ask the host; the host decides, so this only sends a request.
function renderAskHost(room) {
  const status = room.nowPlaying?.status;
  // A co-host doesn't ask; they have the controls themselves.
  document.getElementById("ask-host").hidden = amCohost || (status !== "playing" && status !== "paused");
  const play = document.getElementById("ask-play");
  play.dataset.kind = status === "paused" ? "resume" : "pause";
  play.textContent = status === "paused" ? "Resume" : "Pause";
}

async function askHost(event) {
  const button = event.target.closest("button[data-kind]");
  if (!button) return;
  button.disabled = true;
  try {
    const response = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: button.dataset.kind }),
    });
    const body = await response.json().catch(() => ({}));
    showAskMessage(body.message ?? body.error ?? "Couldn't ask the host right now.", response.ok ? "info" : "error");
  } catch (error) {
    console.error(error);
    showAskMessage("Couldn't reach the host.", "error");
  } finally {
    button.disabled = false;
  }
}

function showAskMessage(text, tone) {
  const message = document.getElementById("ask-message");
  message.textContent = text;
  message.dataset.tone = tone;
  message.hidden = false;
}

document.getElementById("ask-host").addEventListener("click", askHost);

// Who's here right now, names only, in the same colours as chat; you're listed first.
function renderOnline(people, badges) {
  const others = people.filter((person) => person.seatId !== mySeatId);
  const me = people.find((person) => person.seatId === mySeatId);
  const ordered = me ? [me, ...others] : others;
  document.getElementById("online").hidden = ordered.length === 0;
  document.getElementById("online-label").textContent = `In the room · ${ordered.length}`;
  document.getElementById("online-list").replaceChildren(
    ...ordered.map((person) => {
      const item = element("li", `online-person ${nameTone(person.seatId)}`, person === me ? "You" : person.name);
      item.append(...badgeMarks(badges[person.seatId]));
      return item;
    }),
  );
}
