import { Activity } from "./activity";
import { Banter, type BanterLine } from "./banter";
import type { BanterDecision } from "./banter-api";
import { describeResult, Polls, type CreateResult, type PollInput } from "./polls";
import { OpenQuizzes, type OpenQuizCreateResult, type OpenQuizInput } from "./open-quiz";
import { describeWinner, Quizzes, type QuizCreateResult, type QuizInput, type QuizView } from "./quiz";
import { queueToSaved, savedToQueue, type SwapResult } from "./swap";
import { ChatLog } from "./chat";
import { CoHosts } from "./cohosts";
import { RememberedDevices } from "./remembered-devices";
import { DeviceNames } from "./device-names";
import { listInviteViews } from "./host-api";
import { inviteBaseUrl } from "./invite";
import { JoinRequests } from "./join-requests";
import { joinUrls } from "./network";
import { NetworkWatcher } from "./network-watch";
import { buildPeopleView, type RemoveAction, withoutDeviceDetails } from "./people-api";
import { createDebouncedSaver, DEFAULT_MAX_SONG_MINUTES, SnapshotStore, type HostSettings, type Snapshot } from "./persistence";
import { Playback, type PlayedTrack } from "./playback";
import { PlaybackAsks } from "./playback-asks";
import { PlaylistReader } from "./playlist";
import { HOST_IDENTITY } from "./queue-api";
import { TrackQueue, type QueueOrder } from "./queue";
import { SavedForLater } from "./saved";
import { ReactionLimiter, ReactionTally } from "./reactions";
import { SearchLimiter, SongSearch } from "./search";
import { describeShoutOut, ShoutOuts } from "./shout-outs";
import { Hosts } from "./hosts";
import { LyricsFinder, type Lyrics } from "./lyrics";
import { SkipVotes } from "./skip-votes";
import { createAccessCode, SessionStore, type Session, type SharedCodePolicy } from "./sessions";
import { SocketRegistry, type RoomState, type ServerMessage } from "./sockets";

// Suspensions lift, join requests and chat messages expire on their own; whoever shows them is
// refreshed when that happens.
const EXPIRY_CHECK_MS = 15_000;
// The deck reports a pause within a few seconds of being told to.
const COHOST_PAUSE_MS = 10_000;

export interface AppOptions {
  youtubeApiKey: string | null;
  /** Lets the host's computer join as a guest too, so tests and development need only one machine. */
  allowHostAsGuest?: boolean;
  /** Called after the host starts a new session, with the new access code. */
  onNewSession: (accessCode: string) => void;
  /** Called when this machine's network addresses change, e.g. it moved to another Wi-Fi. */
  onNetworkChange: (joinUrls: string[]) => void;
}

/**
 * The party's shared state and what happens when it changes: who is seated, the queue, playback,
 * the host's settings, and keeping the deck, the guests and the saved snapshot in step.
 */
export class App {
  readonly sessions = new SessionStore(createAccessCode());
  readonly sockets = new SocketRegistry();
  readonly queue = new TrackQueue();
  readonly saved = new SavedForLater();
  readonly playback = new Playback(this.queue, Date.now, (videoId) => this.reactions.view(videoId).love.length);
  readonly settings: HostSettings = { sharedQr: true, volume: 80, maxSongMinutes: DEFAULT_MAX_SONG_MINUTES, shoutOuts: true, banter: true, guestBanter: true, queueOrder: "fair", lyrics: true, guestPolls: false };
  readonly devices = new DeviceNames(() => this.pushPeople());
  readonly joinRequests = new JoinRequests();
  readonly searchLimiter = new SearchLimiter();
  readonly reactionLimiter = new ReactionLimiter();
  readonly reactions = new ReactionTally();
  readonly skipVotes = new SkipVotes();
  readonly chat = new ChatLog();
  readonly shoutOuts = new ShoutOuts();
  // Carries over to new sessions, because it compares one day with another.
  readonly activity = new Activity();
  // Nobody is teased in an empty room.
  readonly banter = new Banter((who) => this.onlineGuestCount() > 0 && (who === "host" ? this.settings.banter : this.settings.guestBanter));
  readonly polls = new Polls();
  readonly quizzes = new Quizzes();
  readonly openQuizzes = new OpenQuizzes();
  readonly lyricsFinder = new LyricsFinder();
  readonly asks = new PlaybackAsks();
  readonly cohosts = new CoHosts();
  readonly hosts = new Hosts();
  // Kept across new sessions on purpose: it's what lets a returning guest skip the code.
  readonly rememberedDevices = new RememberedDevices();
  readonly snapshots = new SnapshotStore();
  readonly saver = createDebouncedSaver(() => this.snapshots.save(this.#takeSnapshot()));
  readonly songSearch: SongSearch;
  readonly playlists: PlaylistReader;
  readonly resumed: boolean;
  readonly allowHostAsGuest: boolean;
  /** The port the server is listening on; set once listening starts. */
  port = 0;

  #onNewSession: (accessCode: string) => void;
  #onNetworkChange: (joinUrls: string[]) => void;
  #lastListSizes: string;

  constructor(options: AppOptions) {
    this.allowHostAsGuest = options.allowHostAsGuest ?? false;
    this.songSearch = new SongSearch({ apiKey: options.youtubeApiKey });
    this.playlists = new PlaylistReader({ apiKey: options.youtubeApiKey });
    this.#onNewSession = options.onNewSession;
    this.#onNetworkChange = options.onNetworkChange;
    this.playback.onEnded((song) => {
      this.#celebrate(song);
      this.#teaseForSong(song);
    });
    this.resumed = this.#restore(this.snapshots.load());
    this.#lastListSizes = this.#listSizes();
  }

  // Everyone, every invite and the queue are dropped and a new code is issued; the host's
  // preferences (mode, sharing, volume) carry over because they belong to the host, not the party.
  // keepHosting: whoever started it from another device is still a host once they're back in.
  startNewSession(keepHosting?: string): void {
    for (const seatId of this.hosts.seats()) if (seatId !== keepHosting) this.removeHost(seatId);
    this.sockets.kickAllGuests("session-ended");
    this.joinRequests.clear();
    this.sessions.reset(createAccessCode());
    this.queue.clear();
    this.saved.clear();
    this.playback.clear();
    this.chat.clear();
    this.shoutOuts.clear();
    this.banter.clear();
    this.polls.clear();
    this.quizzes.clear();
    this.#scheduleQuiz();
    this.openQuizzes.clear();
    this.#scheduleOpenQuiz();
    this.sockets.broadcastChat([]);
    this.asks.clear();
    this.pushAsks();
    this.cohosts.clear();
    this.snapshots.save(this.#takeSnapshot());
    // Another deck may have started it, so none of them can count on reloading.
    this.#pushJoinInfo(joinUrls(this.port));
    this.onSessionsChanged();
    this.publishRoom();
    this.#onNewSession(this.sessions.accessCode);
  }

  #pushJoinInfo(urls: string[]): void {
    this.sockets.sendToDecks({ type: "join", join: { accessCode: this.sessions.accessCode, joinUrls: urls } });
  }

  // Invite links must work from other devices, so the host's links always use the LAN address.
  hostInviteBaseUrl(): string {
    return inviteBaseUrl(null, joinUrls(this.port), this.port);
  }

  // Shared QR on: the host lets each shared-code joiner in. Off: personal invites only.
  sharedCodePolicy(): SharedCodePolicy {
    return this.settings.sharedQr ? "approval" : "closed";
  }

  roomState(): RoomState {
    return {
      queue: this.queue.tracks,
      nowPlaying: this.playback.current,
      history: this.playback.history,
      reactions: this.reactions.view(this.playback.current?.track.videoId ?? null),
      skipVotes: this.skipVotes.view(this.playback.current?.track.id ?? null, this.sockets.onlineSeatIds()),
      mode: this.playback.mode,
      sharedQr: this.settings.sharedQr,
      volume: this.settings.volume,
      maxSongMinutes: this.settings.maxSongMinutes,
      online: this.sockets.onlinePeople(HOST_IDENTITY),
      cohosts: this.cohosts.view(this.onlineGuestCount()),
      hosts: this.hosts.seats(),
      shoutOuts: this.settings.shoutOuts,
      banterOn: this.settings.banter,
      guestBanterOn: this.settings.guestBanter,
      banterReview: { reports: this.banter.reported.map(({ seatIds }) => seatIds.length), retired: this.banter.retired.length },
      queueOrder: this.settings.queueOrder,
      lyricsOn: this.settings.lyrics,
      guestPolls: this.settings.guestPolls,
      lyrics: this.#currentLyrics(),
      badges: this.settings.shoutOuts ? this.shoutOuts.badges() : {},
    };
  }

  peopleView() {
    return buildPeopleView(this.sessions, this.queue, this.joinRequests.list(), {
      deviceName: (ip) => this.devices.get(ip),
      isOnline: (tokenHash) => this.sockets.isOnline(tokenHash),
    });
  }

  /** False if they've left. */
  makeHost(seatId: string): boolean {
    const person = this.sessions.listPeople().find((candidate) => candidate.seatId === seatId);
    if (!person) return false;
    this.hosts.add(person);
    console.log(`  ${person.name} is now a host.`);
    this.publishRoom();
    return true;
  }

  removeHost(seatId: string): void {
    if (!this.hosts.remove(seatId)) return;
    this.sockets.closeRemoteDecks(seatId);
    this.pushActingHosts();
    this.publishRoom();
  }

  /**
   * Someone was seated again. They stay a host only if this browser's previous seat token is the one
   * made a host: other browsers may have held the same seat before.
   */
  onSeatedAgain(session: Session, previousTokenHash: string | undefined): void {
    const { seatId } = session;
    if (!this.hosts.has(seatId) || this.hosts.includes(session)) return;
    if (previousTokenHash !== undefined && this.hosts.includes({ seatId, tokenHash: previousTokenHash })) this.hosts.add(session);
    else this.removeHost(session.seatId);
  }

  /** Whether this browser, or the deck it has open, still belongs to a seated host. */
  isHostDeck(deck: { seatId: string; tokenHash: string }): boolean {
    return this.hosts.includes(deck) && this.sessions.isSeated(deck.tokenHash);
  }

  #closeUnseatedDecks(): void {
    this.sockets.closeUnseatedDecks((tokenHash) => this.sessions.isSeated(tokenHash));
  }

  /** Tells every deck who has one open on another device. */
  pushActingHosts = (): void => {
    const open = this.sockets.remoteDeckSeats();
    const people = this.sessions.listPeople().filter((person) => open.has(person.seatId)).map(({ seatId, name }) => ({ seatId, name }));
    this.sockets.sendToDecks({ type: "acting-hosts", people });
  };

  /** Co-hosts holding powers right now; they get the deck's people and request lists too. */
  activeCohostSeats(): Set<string> {
    const online = this.onlineGuestCount();
    return new Set(this.cohosts.view(online).filter((cohost) => cohost.active).map((cohost) => cohost.seatId));
  }

  /** Guests connected right now; sets how many co-hosts can be active. */
  onlineGuestCount(): number {
    return this.sockets.onlineSeatIds().size;
  }

  /** Whoever's song is playing counts as having had their turn this round. */
  playingSeatId(): string | null {
    return this.playback.current?.track.addedBy.seatId ?? null;
  }

  /**
   * Looks up the playing song's lyrics once the deck knows its length, which the match needs.
   * Called on every progress report; it asks once per song.
   */
  lookUpLyrics(): void {
    const now = this.playback.current;
    if (!this.settings.lyrics || !now || now.durationSeconds <= 0 || this.#lyricsLookedUpFor === now.track.id) return;
    const { track, durationSeconds } = now;
    this.#lyricsLookedUpFor = track.id;
    void this.lyricsFinder.find({ videoId: track.videoId, title: track.title, channel: track.channel, durationSeconds }).then((lyrics) => {
      if (this.playback.current?.track.id !== track.id) return;
      this.#lyrics = { trackId: track.id, lyrics };
      if (lyrics) this.publishRoom();
    });
  }

  #lyrics: { trackId: string; lyrics: Lyrics | null } | null = null;
  #lyricsLookedUpFor: string | null = null;

  #currentLyrics(): RoomState["lyrics"] {
    const found = this.#lyrics;
    if (!this.settings.lyrics || !found?.lyrics || found.trackId !== this.playback.current?.track.id) return null;
    return { ...found.lyrics, trackId: found.trackId };
  }

  setQueueOrder(order: QueueOrder): boolean {
    if (!this.setSetting("queueOrder", order)) return false;
    this.queue.setOrder(order, this.playingSeatId());
    return true;
  }

  setSetting<K extends keyof HostSettings>(key: K, value: HostSettings[K]): boolean {
    if (this.settings[key] === value) return false;
    this.settings[key] = value;
    return true;
  }

  // The handlers below are passed around as callbacks, so they are bound arrow functions.

  // The deck's People list: who is seated, online, and how many songs each has waiting.
  pushPeople = (): void => {
    const people = this.peopleView();
    this.sockets.sendToDecks({ type: "people", people });
    this.sockets.sendToSeats(this.activeCohostSeats(), { type: "people", people: withoutDeviceDetails(people) });
  };

  // Seats or invites changed: the deck's invite list needs refreshing and the session saving.
  onSessionsChanged = (): void => {
    this.#lastListSizes = this.#listSizes();
    this.#closeUnseatedDecks();
    this.sockets.sendToDecks({ type: "invites", invites: listInviteViews(this.sessions, this.hostInviteBaseUrl()) });
    this.pushPeople();
    this.saver.schedule();
  };

  // Room state changed: tell everyone and save. Queue counts in People change with it. One
  // action often changes several things at once, so calls in the same tick send one update.
  publishRoom = (): void => {
    if (this.#publishQueued) return;
    this.#publishQueued = true;
    queueMicrotask(() => {
      this.#publishQueued = false;
      this.#refillFromSaved();
      this.sockets.broadcastRoom(this.roomState());
      this.#pushSaved();
      this.#pushPolls();
      this.pushPeople();
      if (this.#settleAsks()) this.pushAsks();
      this.saver.schedule();
    });
  };
  #publishQueued = false;

  // Anything that frees a slot (a song played, skipped or removed) ends in publishRoom, so this is
  // the one place saved songs move into the queue.
  #refillFromSaved(): void {
    const { promoted, dropped } = this.saved.refill(this.queue, this.playback.current?.track ?? null);
    for (const track of dropped) this.#sendTo(track.addedBy.seatId, { type: "saved-dropped", title: track.title });
    if (promoted.length > 0 && this.sockets.hasReadyPlayer) this.playback.startIfIdle();
  }

  // A vote changes only the polls, so it skips the full room update.
  publishPolls = (): void => {
    this.#pushPolls();
    this.saver.schedule();
  };

  #pushPolls(): void {
    const now = Date.now();
    this.sockets.sendToDecks({ type: "polls", polls: this.#asked(HOST_IDENTITY.seatId), now });
    for (const seatId of this.sockets.onlineSeatIds()) {
      this.sockets.sendToSeats(new Set([seatId]), { type: "polls", polls: this.#asked(seatId), now });
    }
  }

  // Polls, questions and quizzes in the order they were started, as this person sees them.
  #asked(seatId: string) {
    return [...this.polls.viewFor(seatId), ...this.quizzes.viewFor(seatId), ...this.openQuizzes.viewFor(seatId)].sort((a, b) => a.createdAt - b.createdAt);
  }

  startPoll(author: { seatId: string; name: string }, input: PollInput): CreateResult {
    if (this.quizzes.hasOpen) return { ok: false, reason: "one-open" };
    const result = this.polls.create(author, input);
    if (!result.ok) return result;
    this.chat.postPoll(author, result.poll.id, result.poll.question);
    this.publishChat();
    this.publishPolls();
    return result;
  }

  startQuiz(author: { seatId: string; name: string }, input: QuizInput): QuizCreateResult {
    if (this.polls.open) return { ok: false, reason: "one-open" };
    const result = this.quizzes.create(author, input);
    if (!result.ok) return result;
    this.chat.postQuiz(author, result.quiz.id, `${result.quiz.count} questions`);
    this.publishChat();
    this.publishPolls();
    this.#scheduleQuiz();
    return result;
  }

  /** Call after an answer or when time may be up: moves the quiz on if it's due, and tells everyone. */
  updateQuiz(): void {
    const moved = this.quizzes.advance(this.sockets.onlineSeatIds());
    if (moved?.closed) this.#announceQuizResult(moved);
    this.publishPolls();
    this.#scheduleQuiz();
  }

  /** Runs alongside a poll or a live quiz: open for hours, it would otherwise block them all. */
  startOpenQuiz(author: { seatId: string; name: string }, input: OpenQuizInput): OpenQuizCreateResult {
    const result = this.openQuizzes.create(author, input);
    if (!result.ok) return result;
    this.chat.postQuiz(author, result.quiz.id, `${result.quiz.count} questions, ${describeOpenFor(input.minutes)}`);
    this.publishChat();
    this.updateOpenQuiz();
    return result;
  }

  /** Call after someone plays or when time may be up: closes the quiz if it's due, and tells everyone. */
  updateOpenQuiz(): void {
    const closed = this.openQuizzes.closeExpired();
    if (closed) this.#announceQuizResult(closed);
    this.publishPolls();
    this.#scheduleOpenQuiz();
  }

  #openQuizTimer: ReturnType<typeof setTimeout> | null = null;

  #scheduleOpenQuiz(): void {
    if (this.#openQuizTimer) clearTimeout(this.#openQuizTimer);
    const at = this.openQuizzes.nextChangeAt;
    this.#openQuizTimer = at === null ? null : setTimeout(() => this.updateOpenQuiz(), Math.max(0, at - Date.now()));
  }

  #announceQuizResult(quiz: Pick<QuizView, "id" | "standings" | "count">): void {
    this.chat.postPollResult(quiz.id, describeWinner(quiz));
    this.publishChat();
    this.postBanter(this.banter.quizFinished(quiz.standings, (name) => this.sessions.listPeople().find((person) => person.name === name)));
  }

  #quizTimer: ReturnType<typeof setTimeout> | null = null;

  #scheduleQuiz(): void {
    if (this.#quizTimer) clearTimeout(this.#quizTimer);
    const at = this.quizzes.nextChangeAt;
    this.#quizTimer = at === null ? null : setTimeout(() => this.updateQuiz(), Math.max(0, at - Date.now()));
  }

  /** Closes a poll or ends a quiz now, and announces its result. False if it wasn't open. */
  closePoll(pollId: string): boolean {
    const ended = this.quizzes.end(pollId) ?? this.openQuizzes.end(pollId);
    if (ended) {
      this.#announceQuizResult(ended);
      this.publishPolls();
      this.#scheduleQuiz();
      this.#scheduleOpenQuiz();
      return true;
    }
    const closed = this.polls.close(pollId);
    if (!closed) return false;
    this.chat.postPollResult(closed.id, describeResult(closed));
    this.publishChat();
    this.publishPolls();
    return true;
  }

  #closeExpiredPolls(): void {
    const closed = this.polls.closeExpired();
    if (closed.length === 0) return;
    for (const poll of closed) this.chat.postPollResult(poll.id, describeResult(poll));
    this.publishChat();
    this.publishPolls();
  }

  // Each list is private, so it goes only to its owner: the deck for the host, the phone for a guest.
  #pushSaved(): void {
    this.sockets.sendToDecks({ type: "saved", saved: this.saved.listFor(HOST_IDENTITY.seatId) });
    const guestLists = this.saved.allLists().filter((list) => list.seatId !== HOST_IDENTITY.seatId);
    this.sockets.sendToDecks({ type: "everyone-saved", lists: guestLists });
    for (const seatId of this.sockets.onlineSeatIds()) {
      this.sockets.sendToSeats(new Set([seatId]), { type: "saved", saved: this.saved.listFor(seatId) });
    }
  }

  /** A saved song swaps into Up next for its owner's last queued song. */
  swapSavedIntoQueue(trackId: string, seatId: string): SwapResult {
    const result = savedToQueue(this.queue, this.saved, trackId, seatId, this.playback.current?.track ?? null);
    if (result.ok) this.onQueueChanged();
    return result;
  }

  /** A queued song swaps out for its owner's first saved song. */
  swapQueuedIntoSaved(trackId: string, seatId: string): SwapResult {
    const result = queueToSaved(this.queue, this.saved, trackId, seatId, () => this.#refillFromSaved());
    if (result.ok) this.publishRoom();
    return result;
  }

  /** The host takes a song off a guest's saved list; the guest is told. False if it's gone already. */
  removeGuestSaved(trackId: string): boolean {
    const track = this.saved.find(trackId);
    if (!track || track.addedBy.seatId === HOST_IDENTITY.seatId) return false;
    this.saved.remove(trackId, track.addedBy.seatId);
    this.#sendTo(track.addedBy.seatId, { type: "saved-removed-by-host", title: track.title });
    this.publishRoom();
    return true;
  }

  #sendTo(seatId: string, message: ServerMessage): void {
    if (seatId === HOST_IDENTITY.seatId) this.sockets.sendToDecks(message);
    else this.sockets.sendToSeats(new Set([seatId]), message);
  }

  // Guests' requests to the host; the deck and active co-hosts show them.
  pushAsks = (): void => {
    const message = { type: "asks", asks: this.asks.list() } as const;
    this.sockets.sendToDecks(message);
    this.sockets.sendToSeats(this.activeCohostSeats(), message);
  };

  publishChat = (): void => {
    this.sockets.broadcastChat(this.chat.messages);
    this.saver.schedule();
  };

  // Counted even while shout-outs are off, so turning them back on picks up where the room is.
  // The room is the guests online plus the host at the deck.
  #celebrate = (song: PlayedTrack): void => {
    const { seatId, name } = song.addedBy;
    const listeners = this.onlineGuestCount() + 1;
    const shoutOuts = this.shoutOuts.songEnded({ seatId, name, loves: song.loves, listeners, votedOff: song.skippedBy === "vote" });
    if (!this.settings.shoutOuts || shoutOuts.length === 0) return;
    for (const shoutOut of shoutOuts) this.chat.postShoutOut(shoutOut, describeShoutOut(shoutOut));
    this.publishChat();
  };

  // Called before the next song starts, so the current one is still the song that ended.
  #teaseForSong(song: PlayedTrack): void {
    const { status, positionSeconds = 0 } = this.playback.current ?? {};
    const line = this.banter.songEnded({ ...song, listeners: this.onlineGuestCount() + 1, unplayable: status === "needs-host", positionSeconds, reactions: this.reactions.view(song.videoId) });
    this.postBanter(line ?? this.#teaseForPace());
  }

  /** Someone who was busy last time and is quiet today, or the other way round. */
  #teaseForPace(): BanterLine | null {
    const online = this.sockets.onlineSeatIds();
    const people = this.sessions.listPeople().filter(({ seatId }) => online.has(seatId));
    for (const { name } of people) this.activity.seen(name);
    for (const person of people) {
      const change = this.activity.changeOfPace(person.name);
      const line = change && this.banter.changedPace(person, change);
      if (!line) continue;
      this.activity.teased(person.name);
      return line;
    }
    return null;
  }

  postBanter(line: BanterLine | null): void {
    if (line === null) return;
    this.chat.postBanter(line);
    this.publishChat();
  }

  /** A guest didn't get this banter; the host decides what happens to it. False when it isn't banter that can be reported. */
  reportBanter(messageId: string, seatId: string): boolean {
    const line = this.#banterLineOf(messageId);
    if (line === undefined) return false;
    this.banter.report(line, seatId);
    this.publishRoom();
    return true;
  }

  /** The host didn't get it, so there's nothing to review. */
  retireBanterMessage(messageId: string): boolean {
    const line = this.#banterLineOf(messageId);
    return line !== undefined && this.decideOnBanter(line, "retire");
  }

  /** False when that no longer applies, such as keeping a line nobody reported. */
  decideOnBanter(line: string, decision: BanterDecision): boolean {
    if (decision === "keep") {
      if (!this.banter.keep(line)) return false;
    } else if (decision === "retire") this.banter.retire(line);
    else if (!this.banter.bringBack(line)) return false;
    this.chat.setLineRetired(line, decision === "retire");
    this.publishChat();
    this.publishRoom();
    return true;
  }

  // Undefined for anything else in chat, and for banter too old to say which line it was.
  #banterLineOf(messageId: string): string | undefined {
    return this.chat.messages.find(({ id }) => id === messageId)?.line;
  }

  /** Someone just wrote in chat. */
  onChatted = (): void => {
    this.publishChat();
    this.postBanter(this.banter.chatted(this.chat.messages.filter((message) => message.kind === undefined)));
  };

  // A pause someone else wanted isn't the host fiddling with the button.
  onPaused(): void {
    const wasAsked = this.asks.list().some((ask) => ask.kind === "pause");
    const byCohost = Date.now() - this.#cohostPausedAt < COHOST_PAUSE_MS;
    if (!wasAsked && !byCohost) this.postBanter(this.banter.paused());
  }

  #cohostPausedAt = 0;

  /** A co-host's pause goes through the deck, which then reports it as its own. */
  noteCohostPause(): void {
    this.#cohostPausedAt = Date.now();
  }

  onQueueChanged = (): void => {
    if (this.sockets.hasReadyPlayer) this.playback.startIfIdle();
    this.publishRoom();
  };

  onPersonRenamed = (person: Session): void => {
    this.sockets.renameGuest(person.tokenHash, person.name);
    this.queue.renameOwner(person.seatId, person.name);
    this.saved.renameOwner(person.seatId, person.name);
    this.rememberedDevices.rename(person.seatId, person.name);
    this.pushActingHosts();
    this.playback.renameOwner(person.seatId, person.name);
    this.shoutOuts.rename(person.seatId, person.name);
    this.onSessionsChanged();
    this.publishRoom();
  };

  // A ban also clears the songs they had waiting and what they wrote in chat; kicked or
  // suspended people keep theirs, since they may return.
  onPersonRemoved = (person: Session, action: RemoveAction): void => {
    this.sockets.kickGuest(person.tokenHash, "removed");
    // Their seat is gone, so a co-host role would only hold a slot nobody can use, and a
    // remembered device would let them straight back in.
    this.cohosts.remove(person.seatId);
    this.removeHost(person.seatId);
    this.rememberedDevices.forgetSeat(person.seatId);
    if (action === "ban") {
      this.queue.removeAllBy(person.seatId);
      this.saved.removeAllBy(person.seatId);
      this.shoutOuts.forget(person.seatId);
      if (this.chat.removeAllBy(person.seatId)) this.publishChat();
      const removed = [this.polls.removeVotesBy(person.seatId), this.quizzes.removePlayer(person.seatId), this.openQuizzes.removePlayer(person.seatId)];
      if (removed.includes(true)) this.publishPolls();
    }
    this.onSessionsChanged();
    this.publishRoom();
  };

  // The deck's QR code and every invite link carry the LAN address, so all of them are refreshed.
  watchNetwork(): void {
    const watcher = new NetworkWatcher(
      () => joinUrls(this.port),
      (urls) => {
        this.#pushJoinInfo(urls);
        this.onSessionsChanged();
        this.#onNetworkChange(urls);
      },
    );
    watcher.start();
  }

  startExpiryCheck(): void {
    setInterval(() => {
      if (this.#listSizes() !== this.#lastListSizes) this.onSessionsChanged();
      this.#closeUnseatedDecks();
      if (this.chat.prune()) this.publishChat();
      if (this.asks.prune()) this.pushAsks();
      this.#closeExpiredPolls();
      const cleared = [this.polls.prune(), this.quizzes.prune(), this.openQuizzes.prune()];
      if (cleared.includes(true)) this.publishPolls();
    }, EXPIRY_CHECK_MS).unref();
  }

  /** Saves anything pending and closes the store; call before exiting. */
  shutdown(): void {
    this.saver.flush();
    this.snapshots.close();
  }

  // An ask to pause is done once the song is paused, and an ask to resume once it plays again.
  #settleAsks(): boolean {
    const status = this.playback.current?.status;
    if (status === "paused") return this.asks.resolve("pause");
    if (status === "playing") return this.asks.resolve("resume");
    return this.asks.resolve("pause", "resume");
  }

  #listSizes(): string {
    return `${this.sessions.listBans().length}:${this.joinRequests.list().length}`;
  }

  #takeSnapshot(): Snapshot {
    return {
      sessions: this.sessions.toSnapshot(),
      queue: [...this.queue.tracks],
      saved: this.saved.toSnapshot(),
      playback: this.playback.toSnapshot(),
      settings: { ...this.settings },
      chat: this.chat.toSnapshot(),
      shoutOuts: this.shoutOuts.toSnapshot(),
      polls: this.polls.toSnapshot(),
      quizzes: this.quizzes.toSnapshot(),
      openQuizzes: this.openQuizzes.toSnapshot(),
      activity: this.activity.toSnapshot(),
      banterReview: this.banter.toSnapshot(),
      cohosts: this.cohosts.toSnapshot(),
      hosts: this.hosts.toSnapshot(),
      rememberedDevices: this.rememberedDevices.toSnapshot(),
    };
  }

  #restore(snapshot: Snapshot | null): boolean {
    if (!snapshot) return false;
    this.sessions.restore(snapshot.sessions);
    this.queue.restore(snapshot.queue);
    this.saved.restore(snapshot.saved);
    this.playback.restore(snapshot.playback);
    Object.assign(this.settings, snapshot.settings);
    this.queue.setOrder(this.settings.queueOrder, this.playback.current?.track.addedBy.seatId ?? null);
    this.chat.restore(snapshot.chat);
    this.shoutOuts.restore(snapshot.shoutOuts);
    this.polls.restore(snapshot.polls);
    this.quizzes.restore(snapshot.quizzes);
    this.openQuizzes.restore(snapshot.openQuizzes);
    this.activity.restore(snapshot.activity);
    this.banter.restore(snapshot.banterReview);
    this.#scheduleOpenQuiz();
    this.cohosts.restore(snapshot.cohosts);
    this.hosts.restore(snapshot.hosts);
    this.rememberedDevices.restore(snapshot.rememberedDevices);
    return true;
  }
}

function describeOpenFor(minutes: number | null): string {
  if (minutes === null) return "open until the host closes it";
  if (minutes < 60) return `open for ${minutes} minutes`;
  return minutes === 60 ? "open for 1 hour" : `open for ${minutes / 60} hours`;
}
