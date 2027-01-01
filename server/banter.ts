// Banter: now and then the room teases the host for overdoing it, or anyone for a song, a score or a monologue.
// It's always about what they did, never who they are, and rare enough to stay funny.
import type { SkippedBy } from "./playback";
import type { Reaction } from "./reactions";
import { isCrowdPleaser } from "./shout-outs";

export const COOLDOWN_MS = 5 * 60_000;
const SKIPS = { count: 3, withinMs: 10 * 60_000 };
const PAUSES = { count: 3, withinMs: 5 * 60_000 };
// Guests didn't ask for the spotlight, so each one is left alone for longer.
export const GUEST_COOLDOWN_MS = 30 * 60_000;
const VOTED_OFF_IN_A_ROW = 2;
const ASKS = { count: 3, withinMs: 10 * 60_000 };
// Coming last in a smaller quiz is hardly news.
const MIN_PLAYERS_FOR_LAST = 4;
// A song voted off sooner than this barely played.
const QUICK_EXIT_SECONDS = 30;
export const MONOLOGUE_MESSAGES = 5;
const HOST_SEAT_ID = "host";

type HostOccasion = "skips" | "lovedSkip" | "queueJump" | "votedOff" | "pauses";
type GuestOccasion = "guestVotedOff" | "comeback" | "asks" | "quizZero" | "quizLast";
// Either of them: {name} is then the guest, or "the host".
type AnyoneOccasion = "ownLove" | "ownSkip" | "ownDislike" | "quickExit" | "monologue";
type Occasion = HostOccasion | GuestOccasion | AnyoneOccasion;

// {loves} is how many people loved the song, {name} whoever did it, {seconds} how long it played, and {wish} "louder" or "quieter".
export const LINES: Record<Occasion, readonly string[]> = {
  skips: [
    "Three skips in ten minutes. Is this a party or an audition?",
    "The host has skipped three songs. The skip button would like a break.",
    "Another skip. The host is clearly looking for something. Nobody knows what.",
  ],
  lovedSkip: [
    "{loves} people loved that one. The host did not.",
    "{loves} people were enjoying that. Were.",
    "The host just skipped a song {loves} people loved. Bold.",
  ],
  queueJump: [
    "The host's song has jumped the queue. Pure coincidence, surely.",
    "The host's song moved up. It must know somebody.",
    "The host's song just got a better seat. Lucky song.",
  ],
  votedOff: [
    "The room has reviewed the host's taste. It didn't go well.",
    "The host's own song, voted off. Democracy works.",
    "Even the host isn't safe from the skip vote.",
  ],
  pauses: [
    "Pause, play, pause. The host has found the button.",
    "Three pauses in five minutes. The song would like to finish its sentence.",
    "The host keeps pausing. Dramatic effect, we assume.",
  ],
  guestVotedOff: [
    "{name} has had two in a row voted off. The room remains hopeful.",
    "Two songs, two verdicts. {name} is due a hit.",
    "{name}'s last two didn't make it. Third time lucky.",
  ],
  comeback: [
    "{name} brought that song back. The room has not changed its mind.",
    "That song again? {name} believes in second chances. The room doesn't.",
  ],
  asks: [
    "{name} would like it {wish}. {name} has always wanted it {wish}.",
    "For the third time: {name} wants it {wish}. It's in the minutes.",
  ],
  quizZero: [
    "{name} scored zero. That takes consistency.",
    "Zero points for {name}. A clean sheet, of sorts.",
  ],
  quizLast: [
    "{name} came last, but looked confident doing it.",
    "Somebody has to come last. This time it was {name}.",
  ],
  ownLove: [
    "{name} loves this song. {name} also picked it.",
    "A heart for this song, from {name}, who added it. Totally unbiased.",
    "{name} has reviewed {name}'s taste. Five stars.",
  ],
  ownSkip: [
    "{name} wants to skip {name}'s own song. Even {name} has limits.",
    "{name} added it. {name} wants it gone. We all make mistakes.",
    "Buyer's remorse: {name} is done with {name}'s own song.",
  ],
  ownDislike: [
    "{name} gave their own song a thumbs-down. Honest, at least.",
    "{name} added this, then disliked it. A journey in two taps.",
  ],
  quickExit: [
    "{name}'s song lasted {seconds} seconds. Blink and you missed it.",
    "{seconds} seconds. That's how long the room gave {name}'s song.",
  ],
  monologue: [
    "Five in a row from {name}. Lovely chat they're having.",
    "{name} has the floor. Nobody else seems to want it.",
  ],
};

export interface Person {
  seatId: string;
  name: string;
}

/** What to post, and the guest it's about; null when it's about the host. */
export interface BanterLine {
  text: string;
  about: Person | null;
}

export interface EndedSong {
  videoId: string;
  addedBy: Person;
  loves: number;
  listeners: number;
  skippedBy: SkippedBy | null;
  // It couldn't play here, so skipping it was the only thing to do.
  unplayable: boolean;
  // How far it had got.
  positionSeconds: number;
}

/** Each method takes something that happened and returns the line to post, or null to say nothing. */
export class Banter {
  #skips: number[] = [];
  #pauses: number[] = [];
  // By seat: songs voted off in a row, the ones ever voted off, and when they asked for which volume.
  readonly #votedOffInARow = new Map<string, number>();
  readonly #votedOffSongs = new Map<string, Set<string>>();
  readonly #asks = new Map<string, number[]>();
  readonly #guestTeasedAt = new Map<string, number>();
  #lastLineAt: number | null = null;
  readonly #lastLines = new Map<Occasion, string>();
  readonly #mayTease: (who: "host" | "guests") => boolean;
  readonly #now: () => number;

  constructor(mayTease: (who: "host" | "guests") => boolean, now: () => number = Date.now) {
    this.#mayTease = mayTease;
    this.#now = now;
  }

  songEnded(song: EndedSong): BanterLine | null {
    if (song.addedBy.seatId !== HOST_SEAT_ID) return this.#hostSkipped(song) ?? this.#guestSongEnded(song);
    if (song.skippedBy === "vote") return this.#quickExit(song) ?? this.#teaseHost("votedOff");
    return song.skippedBy === "host" && !song.unplayable ? this.skippedOwnSong(song.addedBy) : null;
  }

  movedOwnSongUp(): BanterLine | null {
    return this.#teaseHost("queueJump");
  }

  paused(): BanterLine | null {
    this.#pauses = this.#recent(this.#pauses, PAUSES.withinMs);
    if (this.#pauses.length < PAUSES.count) return null;
    const line = this.#teaseHost("pauses");
    if (line) this.#pauses = [];
    return line;
  }

  reactedToOwnSong(person: Person, reaction: Reaction): BanterLine | null {
    if (reaction === "love") return this.#teaseAnyone("ownLove", person);
    return reaction === "dislike" ? this.#teaseAnyone("ownDislike", person) : null;
  }

  /** They skipped it, or voted to. */
  skippedOwnSong(person: Person): BanterLine | null {
    return this.#teaseAnyone("ownSkip", person);
  }

  /** seatIds: who wrote each of the latest messages, oldest first. */
  chatted(person: Person, seatIds: readonly string[]): BanterLine | null {
    const latest = seatIds.slice(-MONOLOGUE_MESSAGES);
    const isMonologue = latest.length === MONOLOGUE_MESSAGES && latest.every((seatId) => seatId === person.seatId);
    return isMonologue ? this.#teaseAnyone("monologue", person) : null;
  }

  askedForVolume(person: Person, wish: "louder" | "quieter"): BanterLine | null {
    const key = `${person.seatId}:${wish}`;
    const asks = this.#recent(this.#asks.get(key) ?? [], ASKS.withinMs);
    this.#asks.set(key, asks);
    return asks.length >= ASKS.count ? this.#teaseGuest("asks", person, { wish }) : null;
  }

  /** standings: best first. findGuest: the guest with that name, if they're still here. */
  quizFinished(standings: readonly { name: string; points: number }[], findGuest: (name: string) => Person | undefined): BanterLine | null {
    const last = standings.at(-1);
    const nextToLast = standings.at(-2);
    // A tie on points isn't coming last, and when nobody scored, nobody stands out.
    if (!last || !nextToLast || standings[0]!.points === 0) return null;
    const person = findGuest(last.name);
    if (!person) return null;
    if (last.points === 0) return this.#teaseGuest("quizZero", person);
    return standings.length >= MIN_PLAYERS_FOR_LAST && last.points < nextToLast.points ? this.#teaseGuest("quizLast", person) : null;
  }

  clear(): void {
    this.#skips = [];
    this.#pauses = [];
    for (const byGuest of [this.#votedOffInARow, this.#votedOffSongs, this.#asks, this.#guestTeasedAt]) byGuest.clear();
    this.#lastLineAt = null;
  }

  #hostSkipped(song: EndedSong): BanterLine | null {
    if (song.skippedBy !== "host" || song.unplayable) return null;
    this.#skips = this.#recent(this.#skips, SKIPS.withinMs);
    if (isCrowdPleaser(song)) return this.#teaseHost("lovedSkip", { loves: String(song.loves) });
    if (this.#skips.length < SKIPS.count) return null;
    const line = this.#teaseHost("skips");
    if (line) this.#skips = [];
    return line;
  }

  // Only the room's verdict counts: a song the host or a co-host skipped says nothing about its owner.
  #guestSongEnded(song: EndedSong): BanterLine | null {
    const { addedBy, videoId, skippedBy } = song;
    if (skippedBy === null) this.#votedOffInARow.delete(addedBy.seatId);
    if (skippedBy !== "vote") return null;
    const inARow = (this.#votedOffInARow.get(addedBy.seatId) ?? 0) + 1;
    this.#votedOffInARow.set(addedBy.seatId, inARow);
    const songs = this.#votedOffSongs.get(addedBy.seatId) ?? new Set();
    const cameBack = songs.has(videoId);
    this.#votedOffSongs.set(addedBy.seatId, songs.add(videoId));
    if (cameBack) return this.#teaseGuest("comeback", addedBy);
    return (inARow === VOTED_OFF_IN_A_ROW ? this.#teaseGuest("guestVotedOff", addedBy) : null) ?? this.#quickExit(song);
  }

  #quickExit({ addedBy, positionSeconds }: EndedSong): BanterLine | null {
    const seconds = Math.round(positionSeconds);
    // Under a couple of seconds, the deck may not have reported yet.
    return seconds > 1 && seconds <= QUICK_EXIT_SECONDS ? this.#teaseAnyone("quickExit", addedBy, { seconds: String(seconds) }) : null;
  }

  /** The times still within the window, and now. */
  #recent(times: number[], withinMs: number): number[] {
    const now = this.#now();
    return [...times.filter((time) => now - time < withinMs), now];
  }

  #teaseAnyone(occasion: AnyoneOccasion, person: Person, details: Record<string, string> = {}): BanterLine | null {
    return person.seatId === HOST_SEAT_ID ? this.#teaseHost(occasion, details) : this.#teaseGuest(occasion, person, details);
  }

  #teaseHost(occasion: HostOccasion | AnyoneOccasion, details: Record<string, string> = {}): BanterLine | null {
    return this.#mayTease("host") && this.#isTimeForALine() ? { text: capitalise(this.#write(occasion, { ...details, name: "the host" })), about: null } : null;
  }

  #teaseGuest(occasion: GuestOccasion | AnyoneOccasion, person: Person, details: Record<string, string> = {}): BanterLine | null {
    const teasedAt = this.#guestTeasedAt.get(person.seatId);
    if (teasedAt !== undefined && this.#now() - teasedAt < GUEST_COOLDOWN_MS) return null;
    if (!this.#mayTease("guests") || !this.#isTimeForALine()) return null;
    this.#guestTeasedAt.set(person.seatId, this.#now());
    return { text: this.#write(occasion, { ...details, name: person.name }), about: { seatId: person.seatId, name: person.name } };
  }

  #isTimeForALine(): boolean {
    return this.#lastLineAt === null || this.#now() - this.#lastLineAt >= COOLDOWN_MS;
  }

  #write(occasion: Occasion, details: Record<string, string>): string {
    this.#lastLineAt = this.#now();
    const fresh = LINES[occasion].filter((line) => line !== this.#lastLines.get(occasion));
    const line = fresh[Math.floor(Math.random() * fresh.length)]!;
    this.#lastLines.set(occasion, line);
    return line.replace(/\{(\w+)\}/g, (_, detail: string) => details[detail] ?? "");
  }
}

/** "the host" may start any sentence in a line. */
function capitalise(text: string): string {
  return text.replace(/(^|\. )the host/g, "$1The host");
}
