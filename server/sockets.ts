import type { ChatMessage } from "./chat";
import type { PollView } from "./polls";
import type { OpenQuizView } from "./open-quiz";
import type { QuizView } from "./quiz";
import type { Reaction, ReactionTallyView } from "./reactions";
import type { SkipVoteView } from "./skip-votes";
import type { ServerWebSocket } from "bun";
import type { CohostPeopleView, PeopleView } from "./people-api";
import type { HostInviteView } from "./host-api";
import type { PlaybackAsk } from "./playback-asks";
import type { NowPlaying, PlayedTrack, PlayMode } from "./playback";
import type { QueuedTrack, QueueOrder } from "./queue";
import type { SavedList } from "./saved";
import type { Lyrics } from "./lyrics";
import type { Badge } from "./shout-outs";

export type SocketData = { role: "guest"; tokenHash: string; seatId: string; name: string } | { role: "player" }
  // The deck open on another device by someone acting as host: every control, but no music.
  | { role: "remote-deck"; seatId: string; tokenHash: string };

export interface RoomState {
  queue: readonly QueuedTrack[];
  nowPlaying: NowPlaying | null;
  history: readonly PlayedTrack[];
  skipVotes: SkipVoteView;
  reactions: ReactionTallyView;
  mode: PlayMode;
  // Host switch: whether guests may show and download the shared session QR.
  sharedQr: boolean;
  // Host player volume, 0–100. Only the deck uses it; kept here so it is saved and restored.
  volume: number;
  // Host setting: songs move on after this many minutes; 0 means no limit.
  maxSongMinutes: number;
  // Who is connected right now, by name only; devices and addresses stay on the deck.
  online: OnlinePerson[];
  // Co-hosts in rank order; inactive ones wait for more guests to join.
  cohosts: { seatId: string; rank: number; active: boolean }[];
  // Seats the host made hosts.
  hosts: string[];
  shoutOuts: boolean;
  banterOn: boolean;
  guestBanterOn: boolean;
  // For each banter line waiting for the host, how many didn't get it; and how many lines are retired.
  // The deck fetches the lines themselves when this changes.
  banterReview: { reports: number[]; retired: number };
  queueOrder: QueueOrder;
  lyricsOn: boolean;
  guestPolls: boolean;
  // The playing song's lyrics, once found; null while off, still looking, or when there are none.
  lyrics: (Lyrics & { trackId: string }) | null;
  // Badges by seat; empty while shout-outs are off.
  badges: Record<string, Badge[]>;
}

export interface OnlinePerson {
  seatId: string;
  name: string;
}

export interface JoinInfo {
  accessCode: string;
  joinUrls: string[];
}

export type ServerMessage =
  | { type: "welcome"; name: string; seatId: string; room: RoomState; chat: readonly ChatMessage[] }
  // seatId: whose deck this is, when it isn't the host machine's.
  | { type: "host-welcome"; seatId: string | null; join: JoinInfo; room: RoomState; chat: readonly ChatMessage[] }
  | { type: "chat"; messages: readonly ChatMessage[] }
  | { type: "progress"; trackId: string; status: NowPlaying["status"]; positionSeconds: number; durationSeconds: number }
  | { type: "asks"; asks: PlaybackAsk[] }
  | { type: "control"; action: "pause" | "resume" }
  | { type: "control"; action: "volume"; volume: number }
  | { type: "join"; join: JoinInfo }
  | { type: "room"; room: RoomState }
  | { type: "acting-hosts"; people: OnlinePerson[] }
  | { type: "invites"; invites: HostInviteView[] }
  | { type: "people"; people: PeopleView | CohostPeopleView }
  | { type: "renamed"; name: string }
  | { type: "reaction"; reaction: Reaction; name: string }
  | { type: "kicked"; reason: KickReason }
  // Private to one person: their songs saved past the queue cap, and any that had to be dropped.
  | { type: "saved"; saved: readonly QueuedTrack[] }
  | { type: "saved-dropped"; title: string }
  | { type: "saved-removed-by-host"; title: string }
  // Deck only: every guest's saved list, so the host can check songs before they reach Up next.
  | { type: "everyone-saved"; lists: SavedList[] }
  // Per person, because each view carries only that person's own vote. now: for counting down a quiz
  // on phones whose clocks differ.
  | { type: "polls"; polls: (PollView | QuizView | OpenQuizView)[]; now: number };

// "removed" covers both kick and ban: the guest isn't told which, so a ban isn't advertised.
export type KickReason = "taken-over" | "revoked" | "session-ended" | "removed" | "hosting-ended";

type Socket = ServerWebSocket<SocketData>;

// Custom close code (4000–4999 is reserved for applications) so clients can tell
// "your seat moved" apart from a network drop and not auto-reconnect.
export const CLOSE_TAKEN_OVER = 4001;

export class SocketRegistry {
  readonly #guests = new Map<string, Socket>();
  #player: Socket | null = null;
  #playerReady = false;
  readonly #remoteDecks = new Set<Socket>();

  attachGuest(socket: Socket, room: RoomState, chat: readonly ChatMessage[]): void {
    if (socket.data.role !== "guest") return;
    this.kickGuest(socket.data.tokenHash);
    this.#guests.set(socket.data.tokenHash, socket);
    send(socket, { type: "welcome", name: socket.data.name, seatId: socket.data.seatId, room, chat });
  }

  // One player at a time: a second host tab takes over, so two players never fight over the queue.
  attachPlayer(socket: Socket, join: JoinInfo, room: RoomState, chat: readonly ChatMessage[]): void {
    if (this.#player) kick(this.#player);
    this.#player = socket;
    this.#playerReady = false;
    send(socket, { type: "host-welcome", seatId: null, join, room, chat });
  }

  // Any number at once: they only send commands, so they can't fight over the queue.
  attachRemoteDeck(socket: Socket, join: JoinInfo, room: RoomState, chat: readonly ChatMessage[]): void {
    if (socket.data.role !== "remote-deck") return;
    this.#remoteDecks.add(socket);
    send(socket, { type: "host-welcome", seatId: socket.data.seatId, join, room, chat });
  }

  closeRemoteDecks(seatId: string): void {
    for (const socket of this.#remoteDecks) {
      if (socket.data.role !== "remote-deck" || socket.data.seatId !== seatId) continue;
      this.#remoteDecks.delete(socket);
      kick(socket, "hosting-ended");
    }
  }

  /** Hangs up on decks whose seat was taken over or expired; their page then asks again who it is. */
  closeUnseatedDecks(isSeated: (tokenHash: string) => boolean): void {
    for (const socket of this.#remoteDecks) {
      if (socket.data.role !== "remote-deck" || isSeated(socket.data.tokenHash)) continue;
      this.#remoteDecks.delete(socket);
      socket.close();
    }
  }

  /** Seats with the deck open on their own device right now. */
  remoteDeckSeats(): Set<string> {
    return new Set([...this.#remoteDecks].flatMap((socket) => (socket.data.role === "remote-deck" ? [socket.data.seatId] : [])));
  }

  // Browsers only allow sound after a click, so the player counts once the host pressed Start.
  markPlayerReady(socket: Socket): void {
    if (socket === this.#player) this.#playerReady = true;
  }

  get hasReadyPlayer(): boolean {
    return this.#player !== null && this.#playerReady;
  }

  /** Whether a deck on the host machine is open, playing the music. */
  get hasPlayer(): boolean {
    return this.#player !== null;
  }

  isActivePlayer(socket: Socket): boolean {
    return socket === this.#player;
  }

  // Returns true when the active player left.
  detach(socket: Socket): boolean {
    if (socket.data.role === "guest") {
      if (this.#guests.get(socket.data.tokenHash) === socket) this.#guests.delete(socket.data.tokenHash);
      return false;
    }
    this.#remoteDecks.delete(socket);
    if (socket !== this.#player) return false;
    this.#player = null;
    this.#playerReady = false;
    return true;
  }

  /** Seats with a guest connected right now. */
  onlineSeatIds(): Set<string> {
    const seats = new Set<string>();
    for (const socket of this.#guests.values()) if (socket.data.role === "guest") seats.add(socket.data.seatId);
    return seats;
  }

  /** Everyone connected right now, the host first while the deck is open. */
  onlinePeople(host: OnlinePerson): OnlinePerson[] {
    const people = this.#player ? [host] : [];
    for (const socket of this.#guests.values()) {
      if (socket.data.role === "guest") people.push({ seatId: socket.data.seatId, name: socket.data.name });
    }
    return people;
  }

  isOnline(tokenHash: string): boolean {
    return this.#guests.has(tokenHash);
  }

  // Keeps the live socket's identity in step with a host rename and tells the guest.
  renameGuest(tokenHash: string, name: string): void {
    const socket = this.#guests.get(tokenHash);
    if (socket?.data.role !== "guest") return;
    socket.data.name = name;
    send(socket, { type: "renamed", name });
  }

  kickGuest(tokenHash: string, reason: KickReason = "taken-over"): void {
    const existing = this.#guests.get(tokenHash);
    if (!existing) return;
    this.#guests.delete(tokenHash);
    kick(existing, reason);
  }

  kickAllGuests(reason: KickReason): void {
    for (const socket of this.#guests.values()) kick(socket, reason);
    this.#guests.clear();
  }

  /** The host machine's deck only: it's the one that plays. */
  sendToPlayer(message: ServerMessage): void {
    if (this.#player) send(this.#player, message);
  }

  /** Every open deck: the host machine's and those of people acting as host. */
  sendToDecks(message: ServerMessage): void {
    this.sendToPlayer(message);
    for (const socket of this.#remoteDecks) send(socket, message);
  }

  /** Sends to the given seats' phones, e.g. host-only lists for active co-hosts. */
  sendToSeats(seatIds: ReadonlySet<string>, message: ServerMessage): void {
    if (seatIds.size === 0) return;
    const payload = JSON.stringify(message);
    for (const socket of this.#guests.values()) {
      if (socket.data.role === "guest" && seatIds.has(socket.data.seatId)) socket.send(payload);
    }
  }

  broadcastRoom(room: RoomState): void {
    this.#broadcast({ type: "room", room });
  }

  /** Where the playing song is: sent every few seconds, so it carries nothing else. */
  broadcastProgress(now: NowPlaying): void {
    const { status, positionSeconds, durationSeconds } = now;
    this.#broadcast({ type: "progress", trackId: now.track.id, status, positionSeconds, durationSeconds });
  }

  broadcastChat(messages: readonly ChatMessage[]): void {
    this.#broadcast({ type: "chat", messages });
  }

  #broadcast(message: ServerMessage): void {
    const payload = JSON.stringify(message);
    for (const socket of this.#guests.values()) socket.send(payload);
    this.#player?.send(payload);
    for (const socket of this.#remoteDecks) socket.send(payload);
  }
}

function kick(socket: Socket, reason: KickReason = "taken-over"): void {
  send(socket, { type: "kicked", reason });
  socket.close(CLOSE_TAKEN_OVER, reason);
}

function send(socket: Socket, message: ServerMessage): void {
  socket.send(JSON.stringify(message));
}
