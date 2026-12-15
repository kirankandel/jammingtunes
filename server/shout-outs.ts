// Shout-outs: light recognition for the room, worked out as each song ends. A song the room loved
// adds to its owner's streak, an ordinary song leaves the streak alone, and only a song guests
// vote off ends it. Nothing ranks anyone at the bottom.
// Streaks, the favourite and the small milestones are for the day: a quiet gap (overnight at the
// office) starts a new one. A clock reset would cut a party short at midnight; a gap never does.

export const STREAK_SHOUT_OUTS = [3, 5, 10] as const;
export const ON_FIRE_STREAK = STREAK_SHOUT_OUTS[0];
// Today's songs for the small ones; songs ever played here for the big ones, which take weeks.
export const DAILY_SONG_MILESTONES = [5, 10] as const;
export const ALL_TIME_SONG_MILESTONES = [50, 100, 250] as const;
export const NEW_DAY_AFTER_QUIET_MS = 6 * 60 * 60 * 1000;
// Below this a "favourite" would just be whoever had the first loved song.
export const FAVOURITE_MIN_LOVES = 5;
const MIN_LOVES = 2;
const LOVED_SHARE = 0.25;

// The host's own songs and background music are the host's, and don't take part.
const HOST_SEAT_ID = "host";

export interface FinishedSong {
  seatId: string;
  name: string;
  loves: number;
  listeners: number;
  votedOff: boolean;
}

export type ShoutOut =
  | { kind: "on-fire"; seatId: string; name: string; streak: number }
  | { kind: "crowd-favourite"; seatId: string; name: string; loves: number }
  | { kind: "milestone"; seatId: string; name: string; songs: number; allTime: boolean };

export type Badge = "on-fire" | "crowd-favourite";

interface PersonStats {
  name: string;
  // Today's.
  songs: number;
  loves: number;
  streak: number;
  allTimeSongs: number;
}

export interface ShoutOutsSnapshot {
  // allTimeSongs is missing in sessions saved before days existed.
  people: Record<string, Omit<PersonStats, "allTimeSongs"> & { allTimeSongs?: number }>;
  favouriteSeatId: string | null;
  // When the last song ended; missing in older sessions.
  lastSongAt?: number | null;
}

/** Loved by at least two people and a quarter of the room, so it scales from 3 people to 30. */
export function isCrowdPleaser(song: Pick<FinishedSong, "loves" | "listeners">): boolean {
  return song.loves >= Math.max(MIN_LOVES, Math.ceil(song.listeners * LOVED_SHARE));
}

export class ShoutOuts {
  #people = new Map<string, PersonStats>();
  #favouriteSeatId: string | null = null;
  #lastSongAt: number | null = null;
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  songEnded(song: FinishedSong): ShoutOut[] {
    if (song.seatId === HOST_SEAT_ID) return [];
    if (this.#dayIsOver()) this.#startNewDay();
    this.#lastSongAt = this.#now();
    const stats = this.#people.get(song.seatId) ?? { name: song.name, songs: 0, loves: 0, streak: 0, allTimeSongs: 0 };
    stats.name = song.name;
    stats.songs += 1;
    stats.allTimeSongs += 1;
    stats.loves += song.loves;
    if (song.votedOff) stats.streak = 0;
    else if (isCrowdPleaser(song)) stats.streak += 1;
    this.#people.set(song.seatId, stats);

    const { seatId, name } = song;
    const shoutOuts: ShoutOut[] = [];
    if (isCrowdPleaser(song) && !song.votedOff && (STREAK_SHOUT_OUTS as readonly number[]).includes(stats.streak)) {
      shoutOuts.push({ kind: "on-fire", seatId, name, streak: stats.streak });
    }
    if (this.#takesFavourite(seatId, stats)) {
      this.#favouriteSeatId = seatId;
      shoutOuts.push({ kind: "crowd-favourite", seatId, name, loves: stats.loves });
    }
    if ((DAILY_SONG_MILESTONES as readonly number[]).includes(stats.songs)) {
      shoutOuts.push({ kind: "milestone", seatId, name, songs: stats.songs, allTime: false });
    }
    if ((ALL_TIME_SONG_MILESTONES as readonly number[]).includes(stats.allTimeSongs)) {
      shoutOuts.push({ kind: "milestone", seatId, name, songs: stats.allTimeSongs, allTime: true });
    }
    return shoutOuts;
  }

  /** Who holds what today; nobody, once the room has been quiet long enough for a new day. */
  badges(): Record<string, Badge[]> {
    const badges: Record<string, Badge[]> = {};
    if (this.#dayIsOver()) return badges;
    for (const [seatId, stats] of this.#people) {
      const held: Badge[] = [];
      if (stats.streak >= ON_FIRE_STREAK) held.push("on-fire");
      if (seatId === this.#favouriteSeatId) held.push("crowd-favourite");
      if (held.length > 0) badges[seatId] = held;
    }
    return badges;
  }

  rename(seatId: string, name: string): void {
    const stats = this.#people.get(seatId);
    if (stats) stats.name = name;
  }

  forget(seatId: string): void {
    this.#people.delete(seatId);
    if (this.#favouriteSeatId === seatId) this.#favouriteSeatId = null;
  }

  clear(): void {
    this.#people.clear();
    this.#favouriteSeatId = null;
    this.#lastSongAt = null;
  }

  toSnapshot(): ShoutOutsSnapshot {
    return {
      people: Object.fromEntries([...this.#people].map(([id, stats]) => [id, { ...stats }])),
      favouriteSeatId: this.#favouriteSeatId,
      lastSongAt: this.#lastSongAt,
    };
  }

  restore(snapshot: ShoutOutsSnapshot | undefined): void {
    this.#people = new Map(
      Object.entries(snapshot?.people ?? {}).map(([id, stats]) => [id, { ...stats, allTimeSongs: stats.allTimeSongs ?? stats.songs }]),
    );
    const favourite = snapshot?.favouriteSeatId ?? null;
    this.#favouriteSeatId = favourite !== null && this.#people.has(favourite) ? favourite : null;
    this.#lastSongAt = snapshot?.lastSongAt ?? null;
  }

  #dayIsOver(): boolean {
    return this.#lastSongAt !== null && this.#now() - this.#lastSongAt >= NEW_DAY_AFTER_QUIET_MS;
  }

  // Everyone keeps their all-time count; today's songs, loves, streak and the favourite start over.
  #startNewDay(): void {
    for (const stats of this.#people.values()) Object.assign(stats, { songs: 0, loves: 0, streak: 0 });
    this.#favouriteSeatId = null;
  }

  // The title changes hands only when someone overtakes the holder; a tie leaves it where it is.
  #takesFavourite(seatId: string, stats: PersonStats): boolean {
    if (stats.loves < FAVOURITE_MIN_LOVES || seatId === this.#favouriteSeatId) return false;
    const holder = this.#favouriteSeatId === null ? undefined : this.#people.get(this.#favouriteSeatId);
    return holder === undefined || stats.loves > holder.loves;
  }
}

export function describeShoutOut(shoutOut: ShoutOut): string {
  switch (shoutOut.kind) {
    case "on-fire":
      return shoutOut.streak === ON_FIRE_STREAK
        ? `${shoutOut.name} is on fire: ${shoutOut.streak} crowd-pleasers in a row`
        : `${shoutOut.name} is still on fire: ${shoutOut.streak} crowd-pleasers in a row`;
    case "crowd-favourite":
      return `${shoutOut.name} is the crowd favourite, with ${shoutOut.loves} loves so far`;
    case "milestone":
      return shoutOut.allTime
        ? `${shoutOut.name}'s ${ordinal(shoutOut.songs)} song here just played`
        : `${shoutOut.name}'s ${ordinal(shoutOut.songs)} song today just played`;
  }
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}
