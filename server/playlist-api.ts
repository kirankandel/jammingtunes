// Adding a whole playlist or album. Its songs become the person's own, one by one through the same
// rules as a single song: Up next until their cap, then their saved list, which refills Up next.
import type { App } from "./app";
import type { PlaylistOutcome } from "./playlist";
import { MAX_QUEUED_PER_PERSON, type QueuedTrack, type TrackQueue } from "./queue";
import { MAX_SAVED_PER_PERSON, type SavedForLater } from "./saved";
import { parseVideoId, type VideoDetails } from "./youtube";

const MAX_LINK_LENGTH = 500;

type AddedBy = QueuedTrack["addedBy"];

const FAILURES: Record<Extract<PlaylistOutcome, { ok: false }>["reason"], { status: number; error: string }> = {
  "invalid-link": { status: 400, error: "That doesn't look like a YouTube playlist link." },
  "not-found": { status: 404, error: "Couldn't find any songs there. Private playlists and personal mixes can't be added." },
  unavailable: { status: 503, error: "Couldn't reach YouTube to read the playlist. Try again in a moment." },
};

export interface PlaylistAddCount {
  added: number;
  // How many of those went to the saved list, past the cap in Up next.
  saved: number;
  // Already playing, in Up next, or in this person's saved list.
  repeated: number;
  // No room left in this person's lists.
  leftOut: number;
}

export function addPlaylistSongs(
  videos: readonly VideoDetails[],
  addedBy: AddedBy,
  queue: TrackQueue,
  saved: SavedForLater,
  playing: QueuedTrack | null,
): PlaylistAddCount {
  const count: PlaylistAddCount = { added: 0, saved: 0, repeated: 0, leftOut: 0 };
  for (const video of videos) {
    if (video.videoId === playing?.videoId) {
      count.repeated++;
      continue;
    }
    const queued = queue.add(video, addedBy, playing?.addedBy.seatId ?? null);
    const result = queued.ok || queued.reason === "duplicate" ? queued : saved.save(video, addedBy);
    if (result.ok) {
      count.added++;
      if (!queued.ok) count.saved++;
    } else if (result.reason === "saved-full") count.leftOut++;
    else count.repeated++;
  }
  return count;
}

const songs = (count: number) => (count === 1 ? "1 song" : `${count} songs`);

export function describeAdded(title: string, { added, saved, repeated, leftOut }: PlaylistAddCount): string {
  const parts = [`Added ${songs(added)} from “${title}”.`];
  if (saved > 0) parts.push(`Up next takes ${MAX_QUEUED_PER_PERSON} of yours at a time; the rest wait in Saved for later.`);
  if (repeated > 0) parts.push(`Skipped ${songs(repeated)} already in there.`);
  if (leftOut > 0) parts.push(`${songs(leftOut)} didn't fit: you can save up to ${MAX_SAVED_PER_PERSON}.`);
  return parts.join(" ");
}

/** The songs this person would be adding: not playing, in Up next or in their saved list yet. */
function songsNotYetIn(app: App, videos: readonly VideoDetails[], seatId: string): Set<string> {
  const unowned = new Set(videos.map((video) => video.videoId));
  for (const track of [...app.queue.tracks, ...app.saved.listFor(seatId)]) unowned.delete(track.videoId);
  if (app.playback.current) unowned.delete(app.playback.current.track.videoId);
  return unowned;
}

function roomLeft(app: App, seatId: string): number {
  const queued = app.queue.tracks.filter((track) => track.addedBy.seatId === seatId).length;
  const saved = app.saved.listFor(seatId).length;
  return Math.max(0, MAX_QUEUED_PER_PERSON - queued) + Math.max(0, MAX_SAVED_PER_PERSON - saved);
}

async function readPlaylist(app: App, link: unknown, seatId: string): Promise<PlaylistOutcome | Response> {
  if (typeof link !== "string" || link.length > MAX_LINK_LENGTH) return { ok: false, reason: "invalid-link" };
  if (!app.playlists.isCached(link) && !app.searchLimiter.allow(seatId)) {
    return Response.json({ error: "That's a lot of searching. Give it a minute." }, { status: 429 });
  }
  return app.playlists.read(link);
}

function failure(reason: keyof typeof FAILURES): Response {
  const { status, error } = FAILURES[reason];
  return Response.json({ error }, { status });
}

/** What a playlist link holds, so people see it before adding it. */
export async function handlePreviewPlaylist(request: Request, addedBy: AddedBy, app: App): Promise<Response> {
  const link = new URL(request.url).searchParams.get("link") ?? "";
  const outcome = await readPlaylist(app, link, addedBy.seatId);
  if (outcome instanceof Response) return outcome;
  if (!outcome.ok) return failure(outcome.reason);
  const { title, videos } = outcome.playlist;
  const songId = parseVideoId(link);
  const unowned = songsNotYetIn(app, videos, addedBy.seatId).size;
  return Response.json({
    title,
    count: videos.length,
    unowned,
    fits: Math.min(unowned, roomLeft(app, addedBy.seatId)),
    coverId: videos[0]!.videoId,
    song: videos.find((video) => video.videoId === songId) ?? null,
  });
}

/** stillAllowed asks again, once YouTube has answered, whether whoever sent this may add as addedBy. */
export async function handleAddPlaylist(request: Request, addedBy: AddedBy, app: App, stillAllowed: () => boolean): Promise<Response> {
  const sessionCode = app.sessions.accessCode;
  const body = (await request.json().catch(() => null)) as { link?: unknown } | null;
  const outcome = await readPlaylist(app, body?.link, addedBy.seatId);
  if (outcome instanceof Response) return outcome;
  if (!outcome.ok) return failure(outcome.reason);

  // They may have been removed, or the session started over, while YouTube was answering.
  if (!stillAllowed() || app.sessions.accessCode !== sessionCode) {
    return Response.json({ error: "The session changed before the songs were added." }, { status: 409 });
  }

  const { title, videos } = outcome.playlist;
  const count = addPlaylistSongs(videos, addedBy, app.queue, app.saved, app.playback.current?.track ?? null);
  if (count.added === 0) {
    const error =
      count.leftOut > 0
        ? `Your lists are full: ${MAX_QUEUED_PER_PERSON} songs in Up next and ${MAX_SAVED_PER_PERSON} saved. Add more once some have played.`
        : "Every song in that playlist is already playing, in Up next or in your saved list.";
    return Response.json({ error }, { status: 409 });
  }
  app.onQueueChanged();
  app.postBanter(app.banter.addedSongs(addedBy, count.added));
  return Response.json({ ...count, message: describeAdded(title, count) }, { status: 201 });
}
