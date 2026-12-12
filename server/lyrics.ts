// Lyrics for the playing song, from LRCLIB (lrclib.net), a free database of community lyrics.
// Synced lyrics are only trusted when their track is as long as the video: official videos often
// add an intro or cut the song short, and then the timings would be wrong. Close enough in length
// means the same song in a different edit, so plain lyrics; further off, probably another song.

export const SYNCED_TOLERANCE_SECONDS = 2;
export const PLAIN_TOLERANCE_SECONDS = 30;
const LOOKUP_TIMEOUT_MS = 5000;
const MAX_CACHED = 200;
const LRCLIB = "https://lrclib.net/api/search";

export interface LyricLine {
  // Seconds into the song.
  at: number;
  text: string;
}

export type Lyrics = { kind: "synced"; lines: LyricLine[] } | { kind: "plain"; lines: string[] };

export interface LyricsSong {
  videoId: string;
  title: string;
  channel: string;
  durationSeconds: number;
}

interface LrclibResult {
  id: number;
  duration: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

/** Artist and track from a YouTube title, for the exact search, plus the words for the loose one. */
export function searchTerms(title: string, channel: string): { artist: string; track: string; query: string } {
  const words = (title.split("|")[0] ?? title)
    .replace(/\(.*?\)|\[.*?\]|【.*?】/g, " ")
    .replace(/\b(ft|feat)\.?\s.*$/i, " ")
    .replace(/\s+/g, " ")
    .trim();
  const parts = words.split(/\s*[-–—]\s+|\s+[-–—]\s*/);
  const [artist, track] =
    parts.length >= 2 ? [parts[0]!, parts.slice(1).join(" ")] : [channel.replace(/VEVO$|\s*-\s*Topic$/i, "").trim(), words];
  return { artist, track, query: parts.join(" ") };
}

/** LRC lines ("[01:23.45] words") as timed lines, in order. A line may carry several timestamps. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d{1,2}(?:\.\d+)?)\]/g)];
    if (stamps.length === 0) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const stamp of stamps) lines.push({ at: Number(stamp[1]) * 60 + Number(stamp[2]), text });
  }
  return lines.sort((a, b) => a.at - b.at);
}

export function pickLyrics(results: readonly LrclibResult[], durationSeconds: number): Lyrics | null {
  const byCloseness = [...results].sort((a, b) => Math.abs(a.duration - durationSeconds) - Math.abs(b.duration - durationSeconds));
  const synced = byCloseness.find(
    (result) => result.syncedLyrics && Math.abs(result.duration - durationSeconds) <= SYNCED_TOLERANCE_SECONDS,
  );
  if (synced) {
    const lines = parseLrc(synced.syncedLyrics!);
    if (lines.length > 0) return { kind: "synced", lines };
  }
  const plain = byCloseness.find(
    (result) => result.plainLyrics?.trim() && Math.abs(result.duration - durationSeconds) <= PLAIN_TOLERANCE_SECONDS,
  );
  return plain ? { kind: "plain", lines: plain.plainLyrics!.trim().split(/\r?\n/) } : null;
}

export class LyricsFinder {
  readonly #fetch: typeof fetch;
  // By video; null is remembered too, so a song without lyrics isn't searched again.
  readonly #cache = new Map<string, Lyrics | null>();

  constructor(options: { fetchImpl?: typeof fetch } = {}) {
    this.#fetch = options.fetchImpl ?? fetch;
  }

  /** Lyrics for the song, or null when there are none to trust; never throws. */
  async find(song: LyricsSong): Promise<Lyrics | null> {
    if (this.#cache.has(song.videoId)) return this.#cache.get(song.videoId)!;
    let lyrics: Lyrics | null;
    try {
      lyrics = await this.#lookUp(song);
    } catch (error) {
      console.warn(`Lyrics lookup failed for "${song.title}":`, error);
      return null;
    }
    this.#remember(song.videoId, lyrics);
    return lyrics;
  }

  // The exact search first; the loose one catches titles the split gets wrong.
  async #lookUp(song: LyricsSong): Promise<Lyrics | null> {
    const { artist, track, query } = searchTerms(song.title, song.channel);
    const exact = await this.#search(new URLSearchParams({ track_name: track, artist_name: artist }));
    const found = pickLyrics(exact, song.durationSeconds);
    if (found?.kind === "synced") return found;
    const loose = await this.#search(new URLSearchParams({ q: query }));
    const seen = new Set(exact.map((result) => result.id));
    return pickLyrics([...exact, ...loose.filter((result) => !seen.has(result.id))], song.durationSeconds);
  }

  async #search(params: URLSearchParams): Promise<LrclibResult[]> {
    const response = await this.#fetch(`${LRCLIB}?${params}`, {
      headers: { "User-Agent": "JammingTunes" },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`LRCLIB answered ${response.status}`);
    const body: unknown = await response.json();
    return Array.isArray(body) ? body.filter(isResult) : [];
  }

  #remember(videoId: string, lyrics: Lyrics | null): void {
    if (this.#cache.size >= MAX_CACHED) this.#cache.delete(this.#cache.keys().next().value!);
    this.#cache.set(videoId, lyrics);
  }
}

function isResult(value: unknown): value is LrclibResult {
  const result = value as LrclibResult;
  return typeof result === "object" && result !== null && typeof result.id === "number" && typeof result.duration === "number";
}
