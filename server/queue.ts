import { randomUUID } from "node:crypto";
import type { VideoDetails } from "./youtube";

export interface QueuedTrack extends VideoDetails {
  id: string;
  addedBy: { seatId: string; name: string };
  addedAt: number;
  // Vote order only: who gave it a thumbs-up, and whether the host put it in place by hand.
  votes?: string[];
  pinned?: boolean;
}

/** How Up next is ordered: one song per person per round, rounds sorted by votes, most votes overall, or as added. */
export type QueueOrder = "fair" | "vote" | "top" | "open";
export const QUEUE_ORDERS: readonly QueueOrder[] = ["fair", "vote", "top", "open"];

/** The orders guests vote in, where votes, not the guests themselves, move songs. */
export function isVoteOrder(order: QueueOrder): boolean {
  return order === "vote" || order === "top";
}

export type AddFailure = "duplicate" | "queue-full" | "too-many-queued";
export type AddResult = { ok: true; track: QueuedTrack } | { ok: false; reason: AddFailure };

export const MAX_QUEUE_LENGTH = 200;
// Per person, the host included: with rounds nobody can block others, but without a cap one
// person could still fill the far end of the queue with hours of songs.
export const MAX_QUEUED_PER_PERSON = 4;

// The fairness rule: each person gets one song per round. A new song goes into the earliest
// round where its owner has no song yet, behind everyone already in that round. Existing songs
// never move, and rounds are derived from the order each time, so removals, seat moves and
// restores can't leave them stale.
//
// `playingSeatId` is whoever's song is playing now: it counts as their song for the current
// round, so they can't use the gap to jump straight back in.
export function fairInsertIndex(tracks: readonly QueuedTrack[], seatId: string, playingSeatId: string | null): number {
  const { rounds, songsSoFar } = roundsOf(tracks, playingSeatId);
  const newRound = songsSoFar.get(seatId) ?? 0;
  const index = rounds.findIndex((round) => round > newRound);
  return index === -1 ? tracks.length : index;
}

function roundsOf(tracks: readonly QueuedTrack[], playingSeatId: string | null) {
  const songsSoFar = new Map<string, number>();
  if (playingSeatId) songsSoFar.set(playingSeatId, 1);
  const rounds = tracks.map((track) => {
    const owner = track.addedBy.seatId;
    const round = songsSoFar.get(owner) ?? 0;
    songsSoFar.set(owner, round + 1);
    return round;
  });
  return { rounds, songsSoFar };
}

// Vote order: rounds stay as they are, and within each round more votes play first. Without
// turns, more votes play first whoever added the song. Equal votes go by when each song was
// added, so taking a vote back undoes its effect. A pinned song keeps its slot, and the rest
// fill the slots around it.
export function voteOrder(tracks: readonly QueuedTrack[], playingSeatId: string | null, withinTurns = true): QueuedTrack[] {
  const { rounds } = roundsOf(tracks, playingSeatId);
  const sorted = tracks
    .map((track, index) => ({ track, index, round: withinTurns ? rounds[index]! : 0 }))
    .filter(({ track }) => !track.pinned)
    .sort((a, b) => a.round - b.round || voteCount(b.track) - voteCount(a.track) || a.track.addedAt - b.track.addedAt || a.index - b.index)
    .map(({ track }) => track);
  return tracks.map((track) => (track.pinned ? track : sorted.shift()!));
}

function voteCount(track: QueuedTrack): number {
  return track.votes?.length ?? 0;
}

export class TrackQueue {
  readonly #tracks: QueuedTrack[] = [];
  #order: QueueOrder = "fair";
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get tracks(): readonly QueuedTrack[] {
    return this.#tracks;
  }

  get order(): QueueOrder {
    return this.#order;
  }

  /**
   * Switching to vote order sorts what's queued now. Switching away keeps the order as it stands
   * and lets go of pins; votes are kept for if voting comes back.
   */
  setOrder(order: QueueOrder, playingSeatId: string | null): boolean {
    if (order === this.#order) return false;
    this.#order = order;
    if (isVoteOrder(order)) this.#sortByVotes(playingSeatId);
    else this.#replaceAll(this.#tracks.map(({ pinned: _pinned, ...track }) => track));
    return true;
  }

  /** A thumbs-up, or taking it back. Only in a vote order, and never on your own song. */
  vote(trackId: string, seatId: string, playingSeatId: string | null): boolean {
    if (!isVoteOrder(this.#order)) return false;
    const index = this.#tracks.findIndex((track) => track.id === trackId);
    const track = this.#tracks[index];
    if (!track || track.addedBy.seatId === seatId) return false;
    const votes = track.votes ?? [];
    this.#tracks[index] = { ...track, votes: votes.includes(seatId) ? votes.filter((id) => id !== seatId) : [...votes, seatId] };
    this.#sortByVotes(playingSeatId);
    return true;
  }

  /** In votes-within-turns order: whether turns, not votes, keep this song from playing sooner. */
  heldByTurns(trackId: string, playingSeatId: string | null): boolean {
    if (this.#order !== "vote") return false;
    const at = this.#tracks.findIndex((track) => track.id === trackId);
    const withoutTurns = voteOrder(this.#tracks, playingSeatId, false).findIndex((track) => track.id === trackId);
    return at !== -1 && withoutTurns < at;
  }

  unpin(trackId: string, playingSeatId: string | null): boolean {
    const index = this.#tracks.findIndex((track) => track.id === trackId && track.pinned);
    if (index === -1) return false;
    this.#tracks[index] = { ...this.#tracks[index]!, pinned: false };
    this.#sortByVotes(playingSeatId);
    return true;
  }

  add(video: VideoDetails, addedBy: QueuedTrack["addedBy"], playingSeatId: string | null = null): AddResult {
    if (this.#tracks.length >= MAX_QUEUE_LENGTH) return { ok: false, reason: "queue-full" };
    if (this.#tracks.some((track) => track.videoId === video.videoId)) return { ok: false, reason: "duplicate" };
    const queuedByPerson = this.#tracks.filter((track) => track.addedBy.seatId === addedBy.seatId).length;
    if (queuedByPerson >= MAX_QUEUED_PER_PERSON) return { ok: false, reason: "too-many-queued" };

    const track: QueuedTrack = { ...video, id: randomUUID(), addedBy, addedAt: this.#now() };
    const index = this.#order === "open" ? this.#tracks.length : fairInsertIndex(this.#tracks, addedBy.seatId, playingSeatId);
    this.#tracks.splice(index, 0, track);
    if (isVoteOrder(this.#order)) this.#sortByVotes(playingSeatId);
    return { ok: true, track };
  }

  restore(tracks: readonly QueuedTrack[]): void {
    this.#tracks.splice(0, this.#tracks.length, ...tracks.slice(0, MAX_QUEUE_LENGTH));
  }

  clear(): void {
    this.#tracks.length = 0;
  }

  renameOwner(seatId: string, name: string): void {
    for (const [index, track] of this.#tracks.entries()) {
      if (track.addedBy.seatId === seatId) this.#tracks[index] = { ...track, addedBy: { seatId, name } };
    }
  }

  takeNext(): QueuedTrack | null {
    return this.#tracks.shift() ?? null;
  }

  // Guests may only pull their own tracks.
  remove(trackId: string, seatId: string): boolean {
    return this.#removeWhere((track) => track.id === trackId && track.addedBy.seatId === seatId);
  }

  // Host moderation: any track, whoever added it.
  removeAny(trackId: string): boolean {
    return this.#removeWhere((track) => track.id === trackId);
  }

  /**
   * The host's override of the order: swaps a song with its neighbour. In vote order the moved
   * song is pinned there, so later votes sort around it instead of undoing the move.
   */
  move(trackId: string, direction: "up" | "down", playingSeatId: string | null = null): boolean {
    const from = this.#tracks.findIndex((track) => track.id === trackId);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from === -1 || to < 0 || to >= this.#tracks.length) return false;
    const moved = isVoteOrder(this.#order) ? { ...this.#tracks[from]!, pinned: true } : this.#tracks[from]!;
    [this.#tracks[from], this.#tracks[to]] = [this.#tracks[to]!, moved];
    if (isVoteOrder(this.#order)) this.#sortByVotes(playingSeatId);
    return true;
  }

  /** The host's override, straight to a slot: positions past the end clamp to the last slot. */
  moveTo(trackId: string, position: number, playingSeatId: string | null = null): boolean {
    const from = this.#tracks.findIndex((track) => track.id === trackId);
    const to = clampIndex(position, this.#tracks.length);
    if (from === -1 || from === to) return false;
    const [track] = this.#tracks.splice(from, 1);
    this.#tracks.splice(to, 0, isVoteOrder(this.#order) ? { ...track!, pinned: true } : track!);
    if (isVoteOrder(this.#order)) this.#sortByVotes(playingSeatId);
    return true;
  }

  /**
   * A guest's own reorder: swaps the song with that person's previous or next song, so their
   * order changes but every slot (and everyone else's turn) stays where it was.
   */
  moveOwn(trackId: string, seatId: string, direction: "up" | "down"): boolean {
    // In vote order the room's votes decide; a guest swapping their own songs would fight them.
    if (isVoteOrder(this.#order)) return false;
    const own = this.#tracks.flatMap((track, index) => (track.addedBy.seatId === seatId ? [index] : []));
    const at = own.findIndex((index) => this.#tracks[index]!.id === trackId);
    const other = direction === "up" ? at - 1 : at + 1;
    if (at === -1 || other < 0 || other >= own.length) return false;
    const [from, to] = [own[at]!, own[other]!];
    [this.#tracks[from], this.#tracks[to]] = [this.#tracks[to]!, this.#tracks[from]!];
    return true;
  }

  /**
   * A guest's own reorder, straight to a place among their own songs (0 is their first). Their
   * songs shift through the slots they already hold, so everyone else's turn stays put.
   */
  moveOwnTo(trackId: string, seatId: string, position: number): boolean {
    if (isVoteOrder(this.#order)) return false;
    const slots = this.#tracks.flatMap((track, index) => (track.addedBy.seatId === seatId ? [index] : []));
    const own = slots.map((index) => this.#tracks[index]!);
    const from = own.findIndex((track) => track.id === trackId);
    const to = clampIndex(position, own.length);
    if (from === -1 || from === to) return false;
    own.splice(to, 0, ...own.splice(from, 1));
    slots.forEach((slot, i) => (this.#tracks[slot] = own[i]!));
    return true;
  }

  // Used on ban: everything the person queued goes with them.
  // Their votes go too, so a banned person can't keep shaping the order.
  removeAllBy(seatId: string): number {
    const before = this.#tracks.length;
    const kept = this.#tracks
      .filter((track) => track.addedBy.seatId !== seatId)
      .map((track) => (track.votes?.includes(seatId) ? { ...track, votes: track.votes.filter((id) => id !== seatId) } : track));
    this.#replaceAll(kept);
    return before - this.#tracks.length;
  }

  #sortByVotes(playingSeatId: string | null): void {
    this.#replaceAll(voteOrder(this.#tracks, playingSeatId, this.#order === "vote"));
  }

  #replaceAll(tracks: QueuedTrack[]): void {
    this.#tracks.splice(0, this.#tracks.length, ...tracks);
  }

  #removeWhere(matches: (track: QueuedTrack) => boolean): boolean {
    const index = this.#tracks.findIndex(matches);
    if (index === -1) return false;
    this.#tracks.splice(index, 1);
    return true;
  }
}

export function clampIndex(position: number, length: number): number {
  return Math.min(Math.max(position, 0), length - 1);
}
