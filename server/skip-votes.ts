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

  view(currentTrackId: string | null, onlineGuests: number): SkipVoteView {
    const voterIds = currentTrackId !== null && currentTrackId === this.#trackId ? [...this.#voters] : [];
    return { count: voterIds.length, needed: skipVotesNeeded(onlineGuests), voterIds };
  }
}
