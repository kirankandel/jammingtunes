// Song search for the add box. Uses the YouTube Data API when JT_YOUTUBE_API_KEY is set (stable,
// ~100 searches a day on the free quota); otherwise reads YouTube's public results page, which
// needs no key but can break whenever YouTube changes that page. Pasting a link always works.

export const MAX_QUERY_LENGTH = 100;
export const MAX_RESULTS = 8;
const SEARCH_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 200;
// "Videos only" filter on the results page, so channels and playlists don't take up rows.
const VIDEOS_ONLY = "EgIQAQ%3D%3D";
const INITIAL_DATA = /var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s;

export interface SearchResult {
  videoId: string;
  title: string;
  channel: string;
  // "4:24"; null when the source doesn't say (the Data API's search call has no durations).
  duration: string | null;
}

export type SearchOutcome = { ok: true; results: SearchResult[] } | { ok: false; reason: "unavailable" };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

// Walks YouTube's page data for plain video entries. Live streams have no length and are
// skipped: they can't be queued like a song.
export function parseResultsPage(html: string): SearchResult[] | null {
  const match = INITIAL_DATA.exec(html);
  if (!match?.[1]) return null;
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return null;
  }

  const results: SearchResult[] = [];
  const visit = (node: unknown): void => {
    if (results.length >= MAX_RESULTS || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const renderer = (node as { videoRenderer?: VideoRenderer }).videoRenderer;
    if (renderer) {
      const result = toResult(renderer);
      if (result) results.push(result);
      return;
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(data);
  return results;
}

interface VideoRenderer {
  videoId?: unknown;
  title?: { runs?: { text?: unknown }[] };
  ownerText?: { runs?: { text?: unknown }[] };
  lengthText?: { simpleText?: unknown };
}

function toResult(renderer: VideoRenderer): SearchResult | null {
  const videoId = renderer.videoId;
  const title = (renderer.title?.runs ?? []).map((run) => (typeof run.text === "string" ? run.text : "")).join("");
  const channel = renderer.ownerText?.runs?.[0]?.text;
  const duration = renderer.lengthText?.simpleText;
  if (typeof videoId !== "string" || !VIDEO_ID.test(videoId) || !title || typeof duration !== "string") return null;
  return { videoId, title, channel: typeof channel === "string" ? channel : "", duration };
}

interface ApiResponse {
  items?: { id?: { videoId?: unknown }; snippet?: { title?: unknown; channelTitle?: unknown; liveBroadcastContent?: unknown } }[];
}

// The API returns titles HTML-escaped.
function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function parseApiResponse(body: ApiResponse): SearchResult[] {
  return (body.items ?? []).flatMap((item) => {
    const videoId = item.id?.videoId;
    const title = item.snippet?.title;
    if (typeof videoId !== "string" || !VIDEO_ID.test(videoId) || typeof title !== "string") return [];
    if (item.snippet?.liveBroadcastContent === "live") return [];
    const channel = item.snippet?.channelTitle;
    return [{ videoId, title: decodeEntities(title), channel: typeof channel === "string" ? decodeEntities(channel) : "", duration: null }];
  });
}

export function normalizeQuery(raw: string): string {
  return raw.normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);
}

export class SongSearch {
  readonly #fetch: typeof fetch;
  readonly #apiKey: string | null;
  readonly #now: () => number;
  readonly #cache = new Map<string, { results: SearchResult[]; at: number }>();

  constructor(options: { fetchImpl?: typeof fetch; apiKey?: string | null; now?: () => number } = {}) {
    this.#fetch = options.fetchImpl ?? fetch;
    this.#apiKey = options.apiKey ?? null;
    this.#now = options.now ?? Date.now;
  }

  get source(): "api" | "page" {
    return this.#apiKey ? "api" : "page";
  }

  async search(rawQuery: string): Promise<SearchOutcome> {
    const query = normalizeQuery(rawQuery);
    if (!query) return { ok: true, results: [] };

    const key = query.toLowerCase();
    const cached = this.#cache.get(key);
    if (cached && this.#now() - cached.at < CACHE_TTL_MS) return { ok: true, results: cached.results };

    let results: SearchResult[] | null;
    try {
      results = this.#apiKey ? await this.#searchApi(query, this.#apiKey) : await this.#searchPageWithRetry(query);
    } catch (error) {
      console.warn(`Song search failed for "${query}":`, error);
      return { ok: false, reason: "unavailable" };
    }
    if (!results) return { ok: false, reason: "unavailable" };
    // An empty page may be YouTube having a moment rather than a real "no results": don't keep it.
    if (results.length === 0) return { ok: true, results };

    if (this.#cache.size >= MAX_CACHE_ENTRIES) this.#cache.delete(this.#cache.keys().next().value!);
    this.#cache.set(key, { results, at: this.#now() });
    return { ok: true, results };
  }

  // YouTube now and then serves a results page with no videos for a query that has plenty;
  // asking once more almost always gets the real page.
  async #searchPageWithRetry(query: string): Promise<SearchResult[] | null> {
    const first = await this.#searchPage(query);
    if (first === null || first.length > 0) return first;
    return this.#searchPage(query);
  }

  async #searchPage(query: string): Promise<SearchResult[] | null> {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=${VIDEOS_ONLY}`;
    const response = await this.#fetch(url, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
    });
    if (!response.ok) return null;
    return parseResultsPage(await response.text());
  }

  async #searchApi(query: string, apiKey: string): Promise<SearchResult[] | null> {
    const params = new URLSearchParams({ part: "snippet", type: "video", maxResults: String(MAX_RESULTS), q: query, key: apiKey });
    const response = await this.#fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, {
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(`YouTube Data API search answered ${response.status}; check JT_YOUTUBE_API_KEY and its quota.`);
      return null;
    }
    return parseApiResponse((await response.json()) as ApiResponse);
  }
}

// Per-person limit, so one guest can't hammer YouTube from the host's connection.
export class SearchLimiter {
  readonly #perMinute: number;
  readonly #now: () => number;
  readonly #recent = new Map<string, number[]>();

  constructor(perMinute = 20, now: () => number = Date.now) {
    this.#perMinute = perMinute;
    this.#now = now;
  }

  allow(who: string): boolean {
    const now = this.#now();
    const recent = (this.#recent.get(who) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= this.#perMinute) {
      this.#recent.set(who, recent);
      return false;
    }
    recent.push(now);
    this.#recent.set(who, recent);
    return true;
  }
}
