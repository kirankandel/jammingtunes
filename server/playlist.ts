// Reads a YouTube playlist for the host's background music. Like search, it uses the YouTube Data
// API when JT_YOUTUBE_API_KEY is set, and otherwise YouTube's public playlist page.

import type { VideoDetails } from "./youtube";
import { PAGE_HEADERS, readInitialData } from "./youtube-page";

export const MAX_PLAYLIST_SONGS = 100;
const PLAYLIST_TIMEOUT_MS = 8000;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{12,64}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export interface Playlist {
  title: string;
  videos: VideoDetails[];
}

export type PlaylistOutcome =
  | { ok: true; playlist: Playlist }
  | { ok: false; reason: "invalid-link" | "not-found" | "unavailable" };

/** The playlist id from a playlist or watch link (…?list=PL…), or a bare id. */
export function parsePlaylistId(link: string): string | null {
  const text = link.trim();
  if (PLAYLIST_ID.test(text)) return text;
  try {
    const url = new URL(text.startsWith("http") ? text : `https://${text}`);
    if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(url.hostname)) return null;
    const id = url.searchParams.get("list");
    return id && PLAYLIST_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

interface Lockup {
  contentId?: string;
  contentType?: string;
  metadata?: {
    lockupMetadataViewModel?: {
      title?: { content?: string };
      metadata?: { contentMetadataViewModel?: { metadataRows?: { metadataParts?: { text?: { content?: string } }[] }[] } };
    };
  };
}

/** Songs on a playlist page, in order. Null when the page isn't a readable playlist. */
export function parsePlaylistPage(html: string): Playlist | null {
  const data = readInitialData(html);
  if (data === null) return null;

  // Read separately from the songs: the walk below stops at the song limit, and on the real page
  // the title comes after the song list.
  const title = (data as { metadata?: { playlistMetadataRenderer?: { title?: unknown } } }).metadata?.playlistMetadataRenderer?.title;
  if (typeof title !== "string" || !title) return null;

  const videos: VideoDetails[] = [];
  const visit = (node: unknown): void => {
    if (videos.length >= MAX_PLAYLIST_SONGS || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = node as { lockupViewModel?: Lockup };
    if (record.lockupViewModel) {
      const video = lockupToVideo(record.lockupViewModel);
      if (video) videos.push(video);
      return;
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(data);
  return { title, videos };
}

function lockupToVideo(lockup: Lockup): VideoDetails | null {
  if (lockup.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO" || !lockup.contentId || !VIDEO_ID.test(lockup.contentId)) return null;
  const meta = lockup.metadata?.lockupMetadataViewModel;
  const title = meta?.title?.content;
  if (!title) return null;
  const channel = meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content ?? "";
  // Whether a video plays on other sites isn't on this page; the player finds out and hands
  // blocked songs to the host, as it does for any song.
  return { videoId: lockup.contentId, title, channel, embeddable: true };
}

interface ApiPage {
  items?: { snippet?: { title?: string; videoOwnerChannelTitle?: string; resourceId?: { videoId?: string } } }[];
  nextPageToken?: string;
}

export function parsePlaylistApiItems(page: ApiPage): VideoDetails[] {
  const videos: VideoDetails[] = [];
  for (const item of page.items ?? []) {
    const videoId = item.snippet?.resourceId?.videoId;
    const title = item.snippet?.title;
    // Deleted and private entries keep their slot in the list but have no owner.
    if (!videoId || !VIDEO_ID.test(videoId) || !title || !item.snippet?.videoOwnerChannelTitle) continue;
    videos.push({ videoId, title, channel: item.snippet.videoOwnerChannelTitle, embeddable: true });
  }
  return videos;
}

export class PlaylistReader {
  readonly #fetch: typeof fetch;
  readonly #apiKey: string | null;

  constructor(options: { fetchImpl?: typeof fetch; apiKey?: string | null } = {}) {
    this.#fetch = options.fetchImpl ?? fetch;
    this.#apiKey = options.apiKey ?? null;
  }

  async read(link: string): Promise<PlaylistOutcome> {
    const id = parsePlaylistId(link);
    if (!id) return { ok: false, reason: "invalid-link" };
    try {
      const playlist = this.#apiKey ? await this.#readApi(id, this.#apiKey) : await this.#readPage(id);
      if (!playlist) return { ok: false, reason: "not-found" };
      if (playlist.videos.length === 0) return { ok: false, reason: "not-found" };
      return { ok: true, playlist };
    } catch (error) {
      console.warn(`Reading playlist ${id} failed:`, error);
      return { ok: false, reason: "unavailable" };
    }
  }

  async #readPage(id: string): Promise<Playlist | null> {
    const response = await this.#fetch(`https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(PLAYLIST_TIMEOUT_MS),
      headers: PAGE_HEADERS,
    });
    if (!response.ok) return null;
    return parsePlaylistPage(await response.text());
  }

  async #readApi(id: string, apiKey: string): Promise<Playlist | null> {
    const get = async (path: string, params: Record<string, string>) => {
      const query = new URLSearchParams({ ...params, key: apiKey });
      const response = await this.#fetch(`https://www.googleapis.com/youtube/v3/${path}?${query}`, {
        signal: AbortSignal.timeout(PLAYLIST_TIMEOUT_MS),
      });
      if (!response.ok) {
        console.warn(`YouTube Data API ${path} answered ${response.status}; check JT_YOUTUBE_API_KEY and its quota.`);
        return null;
      }
      return response.json();
    };

    const info = (await get("playlists", { part: "snippet", id })) as { items?: { snippet?: { title?: string } }[] } | null;
    const title = info?.items?.[0]?.snippet?.title;
    if (!title) return null;

    const videos: VideoDetails[] = [];
    let pageToken: string | undefined;
    do {
      const params: Record<string, string> = { part: "snippet", playlistId: id, maxResults: "50" };
      if (pageToken) params.pageToken = pageToken;
      const page = (await get("playlistItems", params)) as ApiPage | null;
      if (!page) return null;
      videos.push(...parsePlaylistApiItems(page));
      pageToken = page.nextPageToken;
    } while (pageToken && videos.length < MAX_PLAYLIST_SONGS);
    return { title, videos: videos.slice(0, MAX_PLAYLIST_SONGS) };
  }
}
