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
  | { ok: false; reason: "not-found" | "unreachable" };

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

  if (response.status === 401 || response.status === 403) {
    // oEmbed withholds the title for blocked videos, so the queue shows a neutral label.
    return { ok: true, video: { videoId, title: "YouTube video", channel: "Plays on YouTube", embeddable: false } };
  }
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
