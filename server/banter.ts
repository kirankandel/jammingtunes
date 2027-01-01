// Banter: now and then the room teases the host for overdoing it, or anyone for a song, a score or a monologue.
// It's always about what they did, never who they are, and rare enough to stay funny.
import type { ChangeOfPace } from "./activity";
import { LINES, type AnyoneOccasion, type GuestOccasion, type HostOccasion, type Occasion } from "./banter-lines";
import type { SkippedBy } from "./playback";
import { REACTIONS, type Reaction, type ReactionTallyView } from "./reactions";
import { isCrowdPleaser } from "./shout-outs";

export const COOLDOWN_MS = 60_000;
const SKIPS = { count: 3, withinMs: 10 * 60_000 };
const PAUSES = { count: 3, withinMs: 5 * 60_000 };
// Guests didn't ask for the spotlight, so each one is left alone for longer.
export const GUEST_COOLDOWN_MS = 5 * 60_000;
// Everyone saw these happen, so saying nothing would feel broken: they never wait for a cooldown.
const BIG_MOMENTS: ReadonlySet<Occasion> = new Set<Occasion>(["lovedSkip", "votedOff", "songVotedOff", "guestVotedOff", "comeback", "quickExit", "quizZero", "quizLast"]);
const VOTED_OFF_IN_A_ROW = 2;
const ASKS = { count: 3, withinMs: 10 * 60_000 };
// Coming last in a smaller quiz is hardly news.
const MIN_PLAYERS_FOR_LAST = 4;
// A song voted off sooner than this barely played.
const QUICK_EXIT_SECONDS = 30;
const MONOLOGUE_MESSAGES = 5;
// Shorter than this in capitals is just "LOL" or a band's name.
const MIN_SHOUTED_LETTERS = 12;
const SKIP_VOTES = { count: 3, withinMs: 15 * 60_000 };
const DISLIKED_IN_A_ROW = 3;
const LOVED_IN_A_ROW = 5;
const REACTIONS_TO_ONE_SONG = 4;
export const BULK_ADD_SONGS = 20;
const UNNOTICED_IN_A_ROW = 3;
// With fewer people around, silence or a single love says little.
const MIN_LISTENERS = 4;
const HOST_SEAT_ID = "host";

export interface Person {
  seatId: string;
  name: string;
}

/** What to post, and the guest it's about; null when it's about the host. */
export interface BanterLine {
  text: string;
  // As written in banter-lines.ts, so this line can be retired.
  line: string;
  about: Person | null;
}

export interface BanterReviewSnapshot {
  retired: string[];
  reported: { line: string; seatIds: string[] }[];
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
  reactions: ReactionTallyView;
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
  readonly #skipVotes = new Map<string, { trackId: string; at: number }[]>();
  // Songs they felt the same way about, one after another, and how often they've reacted to the latest one.
  readonly #mood = new Map<string, { isGood: boolean; videoIds: Set<string> }>();
  readonly #changesOfMind = new Map<string, { videoId: string; count: number }>();
  // Songs they've had play to the end, and how many in a row nobody reacted to.
  readonly #playedOut = new Map<string, Set<string>>();
  readonly #unnoticedInARow = new Map<string, number>();
  #lastLineAt: number | null = null;
  // Lines still to use before any of that kind comes round again.
  readonly #unused = new Map<Occasion, string[]>();
  // Lines guests didn't get, with the seats that said so. They stay in use until the host decides.
  readonly #reports = new Map<string, Set<string>>();
  // Lines the host retired; they never come back unless the host wants them to.
  readonly #retired = new Set<string>();
  readonly #mayTease: (who: "host" | "guests") => boolean;
  readonly #now: () => number;

  constructor(mayTease: (who: "host" | "guests") => boolean, now: () => number = Date.now) {
    this.#mayTease = mayTease;
    this.#now = now;
  }

  songEnded(song: EndedSong): BanterLine | null {
    const isHosts = song.addedBy.seatId === HOST_SEAT_ID;
    switch (song.skippedBy) {
      case null:
        return this.#songPlayedOut(song);
      case "vote":
        return isHosts ? (this.#quickExit(song) ?? this.#teaseHost("votedOff")) : this.#guestVotedOff(song);
      case "host":
        if (song.unplayable) return null;
        return isHosts ? this.skippedOwnSong(song.addedBy) : this.#hostSkipped(song);
      case "co-host":
        return null;
    }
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

  /** Called each time someone gives a song a new or different reaction. */
  reacted(person: Person, reaction: Reaction, song: { videoId: string; addedBy: Person }): BanterLine | null {
    const isOwn = song.addedBy.seatId === person.seatId;
    const isIndecisive = this.#countChangesOfMind(person, song.videoId) >= REACTIONS_TO_ONE_SONG;
    const mood = isOwn ? null : this.#trackMood(person, reaction, song.videoId);
    if (isIndecisive) return this.#teaseAnyone("indecisive", person);
    if (isOwn && reaction === "love") return this.#teaseAnyone("ownLove", person);
    if (isOwn && reaction === "dislike") return this.#teaseAnyone("ownDislike", person);
    return mood && this.#teaseAnyone(mood, person);
  }

  votedToSkip(person: Person, track: { id: string; addedBy: Person }): BanterLine | null {
    if (track.addedBy.seatId === person.seatId) return this.skippedOwnSong(person);
    const now = this.#now();
    const earlier = (this.#skipVotes.get(person.seatId) ?? []).filter(({ at }) => now - at < SKIP_VOTES.withinMs);
    if (earlier.some(({ trackId }) => trackId === track.id)) return null;
    const votes = [...earlier, { trackId: track.id, at: now }];
    this.#skipVotes.set(person.seatId, votes);
    return this.#teaseGuest(votes.length >= SKIP_VOTES.count ? "skipVotes" : "skipVote", person);
  }

  skippedOwnSong(person: Person): BanterLine | null {
    return this.#teaseAnyone("ownSkip", person);
  }

  addedSongs(person: Person, count: number): BanterLine | null {
    return count >= BULK_ADD_SONGS ? this.#teaseAnyone("bulkAdd", person) : null;
  }

  /** messages: the room's latest, oldest first; the last one was just sent. */
  chatted(messages: readonly { seatId: string; name: string; text: string }[]): BanterLine | null {
    const sent = messages.at(-1);
    if (!sent) return null;
    const latest = messages.slice(-MONOLOGUE_MESSAGES);
    const isMonologue = latest.length === MONOLOGUE_MESSAGES && latest.every(({ seatId }) => seatId === sent.seatId);
    if (isMonologue) return this.#teaseAnyone("monologue", sent);
    return isShouted(sent.text) ? this.#teaseAnyone("shouting", sent) : null;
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

  changedPace(person: Person, { kind, isYesterday }: ChangeOfPace): BanterLine | null {
    return this.#teaseGuest(kind, person, { before: isYesterday ? "yesterday" : "last time" });
  }

  get retired(): readonly string[] {
    return [...this.#retired];
  }

  /** For the host to decide on. */
  get reported(): { line: string; seatIds: string[] }[] {
    return [...this.#reports].map(([line, seatIds]) => ({ line, seatIds: [...seatIds] }));
  }

  /** A guest didn't get it. Saying so twice counts once. */
  report(line: string, seatId: string): void {
    if (this.#retired.has(line)) return;
    this.#reports.set(line, (this.#reports.get(line) ?? new Set()).add(seatId));
  }

  /** The host looked at a reported line and it's fine. */
  keep(line: string): boolean {
    return this.#reports.delete(line);
  }

  retire(line: string): void {
    this.#reports.delete(line);
    this.#retired.add(line);
  }

  bringBack(line: string): boolean {
    return this.#retired.delete(line);
  }

  toSnapshot(): BanterReviewSnapshot {
    return { retired: [...this.#retired], reported: this.reported };
  }

  /** An update may have reworded a line, which makes it a new one. */
  restore(snapshot: BanterReviewSnapshot | undefined): void {
    const current = new Set(Object.values(LINES).flat());
    for (const line of snapshot?.retired ?? []) if (current.has(line)) this.#retired.add(line);
    for (const { line, seatIds } of snapshot?.reported ?? []) if (current.has(line)) this.#reports.set(line, new Set(seatIds));
  }

  // The reports and what was retired outlast the session: a line that's hard to get stays hard to get.
  clear(): void {
    this.#skips = [];
    this.#pauses = [];
    const bySeat = [this.#votedOffInARow, this.#votedOffSongs, this.#asks, this.#guestTeasedAt, this.#skipVotes, this.#mood, this.#changesOfMind, this.#playedOut, this.#unnoticedInARow];
    for (const entries of bySeat) entries.clear();
    this.#lastLineAt = null;
  }

  #hostSkipped(song: EndedSong): BanterLine | null {
    this.#skips = this.#recent(this.#skips, SKIPS.withinMs);
    if (isCrowdPleaser(song)) return this.#teaseHost("lovedSkip", { loves: String(song.loves) });
    if (this.#skips.length < SKIPS.count) return null;
    const line = this.#teaseHost("skips");
    if (line) this.#skips = [];
    return line;
  }

  #songPlayedOut({ addedBy, videoId, reactions, listeners }: EndedSong): BanterLine | null {
    const { seatId } = addedBy;
    this.#votedOffInARow.delete(seatId);
    const played = this.#playedOut.get(seatId) ?? new Set();
    const isRepeat = played.has(videoId);
    this.#playedOut.set(seatId, played.add(videoId));
    const wentUnnoticed = REACTIONS.every((reaction) => reactions[reaction].length === 0);
    const unnoticed = wentUnnoticed ? (this.#unnoticedInARow.get(seatId) ?? 0) + 1 : 0;
    this.#unnoticedInARow.set(seatId, unnoticed);

    if (isRepeat) return this.#teaseAnyone("onRepeat", addedBy);
    if (listeners < MIN_LISTENERS) return null;
    if (reactions.love.length === 1 && reactions.love[0] === seatId) return this.#teaseAnyone("onlyFan", addedBy);
    if (unnoticed < UNNOTICED_IN_A_ROW) return null;
    this.#unnoticedInARow.set(seatId, 0);
    return this.#teaseAnyone("noReaction", addedBy);
  }

  #guestVotedOff(song: EndedSong): BanterLine | null {
    const { addedBy, videoId } = song;
    const inARow = (this.#votedOffInARow.get(addedBy.seatId) ?? 0) + 1;
    this.#votedOffInARow.set(addedBy.seatId, inARow);
    const songs = this.#votedOffSongs.get(addedBy.seatId) ?? new Set();
    const cameBack = songs.has(videoId);
    this.#votedOffSongs.set(addedBy.seatId, songs.add(videoId));
    if (cameBack) return this.#teaseGuest("comeback", addedBy);
    if (inARow === VOTED_OFF_IN_A_ROW) return this.#teaseGuest("guestVotedOff", addedBy);
    return this.#quickExit(song) ?? this.#teaseGuest("songVotedOff", addedBy);
  }

  #quickExit({ addedBy, positionSeconds }: EndedSong): BanterLine | null {
    const seconds = Math.round(positionSeconds);
    // Under a couple of seconds, the deck may not have reported yet.
    return seconds > 1 && seconds <= QUICK_EXIT_SECONDS ? this.#teaseAnyone("quickExit", addedBy, { seconds: String(seconds) }) : null;
  }

  #countChangesOfMind({ seatId }: Person, videoId: string): number {
    const latest = this.#changesOfMind.get(seatId);
    const count = latest?.videoId === videoId ? latest.count + 1 : 1;
    this.#changesOfMind.set(seatId, { videoId, count });
    return count;
  }

  // A laugh could mean anything, so it neither counts nor ends a run.
  #trackMood({ seatId }: Person, reaction: Reaction, videoId: string): "hater" | "lovesEverything" | null {
    if (reaction === "laugh") return null;
    const isGood = reaction === "love";
    const before = this.#mood.get(seatId);
    const videoIds = before?.isGood === isGood ? before.videoIds.add(videoId) : new Set([videoId]);
    const inARow = isGood ? LOVED_IN_A_ROW : DISLIKED_IN_A_ROW;
    const isDone = videoIds.size >= inARow;
    this.#mood.set(seatId, { isGood, videoIds: isDone ? new Set() : videoIds });
    if (!isDone) return null;
    return isGood ? "lovesEverything" : "hater";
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
    if (!this.#mayTease("host") || !this.#isTimeFor(occasion)) return null;
    const line = this.#pickLine(occasion);
    return line === null ? null : { text: fillIn(line, { ...details, name: "the host" }), line, about: null };
  }

  #teaseGuest(occasion: GuestOccasion | AnyoneOccasion, person: Person, details: Record<string, string> = {}): BanterLine | null {
    if (!this.#mayTease("guests") || !this.#isTimeFor(occasion, person)) return null;
    const line = this.#pickLine(occasion);
    if (line === null) return null;
    this.#guestTeasedAt.set(person.seatId, this.#now());
    return { text: fillIn(line, { ...details, name: person.name }), line, about: { seatId: person.seatId, name: person.name } };
  }

  #isTimeFor(occasion: Occasion, guest?: Person): boolean {
    if (BIG_MOMENTS.has(occasion)) return true;
    const now = this.#now();
    const teasedAt = guest && this.#guestTeasedAt.get(guest.seatId);
    if (teasedAt !== undefined && now - teasedAt < GUEST_COOLDOWN_MS) return false;
    return this.#lastLineAt === null || now - this.#lastLineAt >= COOLDOWN_MS;
  }

  /** Null once every line of that kind has been retired. */
  #pickLine(occasion: Occasion): string | null {
    const isInUse = (line: string) => !this.#retired.has(line);
    let unused = (this.#unused.get(occasion) ?? []).filter(isInUse);
    if (unused.length === 0) unused = LINES[occasion].filter(isInUse);
    const [line] = unused.splice(Math.floor(Math.random() * unused.length), 1);
    this.#unused.set(occasion, unused);
    if (line === undefined) return null;
    this.#lastLineAt = this.#now();
    return line;
  }
}

/** How a line reads when it isn't about anyone in particular, for the host's review. */
export function exampleOf(line: string): string {
  return fillIn(line, { name: "someone", loves: "5", seconds: "12", wish: "louder", before: "yesterday" });
}

function fillIn(line: string, details: Record<string, string>): string {
  return capitalise(line.replace(/\{(\w+)\}/g, (_, detail: string) => details[detail] ?? ""));
}

/** These may start any sentence in a line. */
function capitalise(text: string): string {
  return text.replace(/(^|[.?!] )(the host|someone|yesterday|last time)/g, (_, start: string, words: string) => start + words[0]!.toUpperCase() + words.slice(1));
}

function isShouted(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.length >= MIN_SHOUTED_LETTERS && text === text.toUpperCase() && text !== text.toLowerCase();
}
