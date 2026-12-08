const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const PATH_PREFIXES = ["/shorts/", "/embed/", "/live/", "/v/"];
const OEMBED_TIMEOUT_MS = 5000;

export interface VideoDetails {
  videoId: string;
  title: string;
  channel: string;
  // False when the owner blocks playback on other sites; the host then opens it on YouTube.
  embeddable: boolean;
}

export type LookupResult =
  | { ok: true; video: VideoDetails }
  | { ok: false; reason: "not-found" | "unreachable" | "unavailable" };

export function parseVideoId(input: string): string | null {
  const text = input.trim();
  if (VIDEO_ID.test(text)) return text;

  let url: URL;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const candidate =
    host === "youtu.be"
      ? url.pathname.slice(1)
      : YOUTUBE_HOSTS.has(host)
        ? (url.searchParams.get("v") ?? idAfterPrefix(url.pathname))
        : null;

  return candidate && VIDEO_ID.test(candidate) ? candidate : null;
}

function idAfterPrefix(pathname: string): string | null {
  const prefix = PATH_PREFIXES.find((p) => pathname.startsWith(p));
  return prefix ? (pathname.slice(prefix.length).split("/")[0] ?? null) : null;
}

// oEmbed needs no API key, so nothing secret ends up inside the shipped binary.
// It answers 400/404 for missing videos and 401/403 when the owner blocks embedding;
// blocked videos are still queued, because the host can play them on YouTube itself.
export async function lookupVideo(videoId: string, fetchImpl: typeof fetch = fetch): Promise<LookupResult> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl)}`;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, { signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS) });
  } catch (error) {
    console.warn(`YouTube lookup failed for ${videoId}:`, error);
    return { ok: false, reason: "unreachable" };
  }

  // oEmbed refuses both videos that block embedding and private ones, and gives no title for
  // either; the watch page's player data tells them apart and has the real title.
  if (response.status === 401 || response.status === 403) return lookupRefusedVideo(videoId, fetchImpl);
  if (!response.ok) return { ok: false, reason: response.status >= 500 ? "unreachable" : "not-found" };

  const body = (await response.json()) as { title?: unknown; author_name?: unknown };
  return {
    ok: true,
    video: {
      videoId,
      title: typeof body.title === "string" ? body.title : "Untitled video",
      channel: typeof body.author_name === "string" ? body.author_name : "Unknown channel",
      embeddable: true,
    },
  };
}

const WATCH_TIMEOUT_MS = 8000;
const PLAYER_RESPONSE = /ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var\s|<\/script>)/s;

interface PlayerData {
  status: string;
  reason: string | null;
  playableInEmbed: boolean | null;
  title: string | null;
  channel: string | null;
}

// Reads the player data embedded in a watch page. Null when it isn't there (for example a
// cookie-consent page), so callers can fall back.
export function parsePlayerData(html: string): PlayerData | null {
  const match = PLAYER_RESPONSE.exec(html);
  if (!match?.[1]) return null;
  let data: {
    playabilityStatus?: { status?: unknown; reason?: unknown; playableInEmbed?: unknown };
    videoDetails?: { title?: unknown; author?: unknown };
  };
  try {
    data = JSON.parse(match[1]);
  } catch {
    return null;
  }
  const playability = data.playabilityStatus;
  if (typeof playability?.status !== "string") return null;
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
  return {
    status: playability.status,
    reason: text(playability.reason),
    playableInEmbed: typeof playability.playableInEmbed === "boolean" ? playability.playableInEmbed : null,
    title: text(data.videoDetails?.title),
    channel: text(data.videoDetails?.author),
  };
}

// The neutral label used when the watch page can't be read: still queued, opened on YouTube.
function blockedVideo(videoId: string, title: string | null = null, channel: string | null = null): LookupResult {
  return {
    ok: true,
    video: { videoId, title: title ?? "YouTube video", channel: channel ?? "Plays on YouTube", embeddable: false },
  };
}

async function lookupRefusedVideo(videoId: string, fetchImpl: typeof fetch): Promise<LookupResult> {
  let html: string;
  try {
    const response = await fetchImpl(`https://www.youtube.com/watch?v=${videoId}`, {
      signal: AbortSignal.timeout(WATCH_TIMEOUT_MS),
      headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
    });
    if (!response.ok) return blockedVideo(videoId);
    html = await response.text();
  } catch (error) {
    console.warn(`YouTube watch page failed for ${videoId}:`, error);
    return blockedVideo(videoId);
  }

  const player = parsePlayerData(html);
  if (!player) return blockedVideo(videoId);
  if (player.status === "OK") {
    return {
      ok: true,
      video: {
        videoId,
        title: player.title ?? "YouTube video",
        channel: player.channel ?? "Plays on YouTube",
        embeddable: player.playableInEmbed === true,
      },
    };
  }
  // Private, removed or unplayable anywhere: queuing it would only fail later on YouTube too.
  if (player.status === "ERROR" || player.status === "UNPLAYABLE" || /private/i.test(player.reason ?? "")) {
    return { ok: false, reason: "unavailable" };
  }
  // Other sign-in walls (such as age checks) still play on YouTube itself.
  return blockedVideo(videoId, player.title, player.channel);
}
