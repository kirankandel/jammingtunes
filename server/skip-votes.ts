// Guests can vote the playing song off. It skips once half of the guests online agree (rounded
// up), and never on a single vote, so one person can't skip everyone's songs alone.

export const MIN_SKIP_VOTES = 2;

export function skipVotesNeeded(onlineGuests: number): number {
  return Math.max(MIN_SKIP_VOTES, Math.ceil(onlineGuests / 2));
}

export interface SkipVoteView {
  count: number;
  needed: number;
  voterIds: string[];
}

export class SkipVotes {
  #trackId: string | null = null;
  #voters = new Set<string>();

  /** Records a vote for the given song; votes for an earlier song are discarded. */
  vote(trackId: string, seatId: string): number {
    if (trackId !== this.#trackId) {
      this.#trackId = trackId;
      this.#voters = new Set();
    }
    this.#voters.add(seatId);
    return this.#voters.size;
  }

  // Only people still here count: someone who voted and then left, or was removed, no longer
  // helps skip, and the bar is set by the same people.
  view(currentTrackId: string | null, onlineSeatIds: ReadonlySet<string>): SkipVoteView {
    const current = currentTrackId !== null && currentTrackId === this.#trackId;
    const voterIds = current ? [...this.#voters].filter((seatId) => onlineSeatIds.has(seatId)) : [];
    return { count: voterIds.length, needed: skipVotesNeeded(onlineSeatIds.size), voterIds };
  }
}
