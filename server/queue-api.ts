import { MAX_QUEUED_PER_PERSON, type AddFailure, type QueuedTrack, type TrackQueue } from "./queue";
import { MAX_SAVED_PER_PERSON, type SavedForLater, type SaveFailure } from "./saved";
import type { SwapFailure, SwapResult } from "./swap";
import { lookupVideo, parseVideoId, type LookupResult } from "./youtube";

type LookupFailure = Extract<LookupResult, { ok: false }>["reason"];

const FAILURES: Record<AddFailure | SaveFailure | LookupFailure | "bad-link" | "now-playing", { status: number; message: string }> = {
  "bad-link": { status: 400, message: "That doesn't look like a YouTube link." },
  "not-found": { status: 404, message: "YouTube couldn't find that video." },
  unavailable: { status: 422, message: "That video is private or unavailable." },
  unreachable: { status: 502, message: "The host couldn't reach YouTube. Check the host's internet connection." },
  duplicate: { status: 409, message: "That song is already in the queue." },
  "now-playing": { status: 409, message: "That song is playing right now." },
  "queue-full": { status: 409, message: "The queue is full. Wait for a few songs to play." },
  "too-many-queued": {
    status: 409,
    message: `You have ${MAX_QUEUED_PER_PERSON} songs waiting. Add another once one has played.`,
  },
  "already-saved": { status: 409, message: "That song is already in your saved list." },
  "saved-full": {
    status: 409,
    message: `You have ${MAX_SAVED_PER_PERSON} songs saved for later. Add more once some have gone in.`,
  },
};

function failure(reason: keyof typeof FAILURES): Response {
  const { status, message } = FAILURES[reason];
  return Response.json({ error: message, reason }, { status });
}

// The host adds songs under its own fixed identity; it never holds a guest seat.
export const HOST_IDENTITY: QueuedTrack["addedBy"] = { seatId: "host", name: "Host" };

export async function handleAddTrack(
  request: Request,
  addedBy: QueuedTrack["addedBy"],
  queue: TrackQueue,
  saved: SavedForLater,
  playing: QueuedTrack | null,
  onChange: () => void,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { link?: unknown } | null;
  const videoId = typeof body?.link === "string" ? parseVideoId(body.link) : null;
  if (!videoId) return failure("bad-link");
  if (playing?.videoId === videoId) return failure("now-playing");

  const lookup = await lookupVideo(videoId);
  if (!lookup.ok) return failure(lookup.reason);

  const added = queue.add(lookup.video, addedBy, playing?.addedBy.seatId ?? null);
  // At the cap, the song waits in the person's own list and goes in when one of theirs has played.
  if (!added.ok && added.reason === "too-many-queued") {
    const kept = saved.save(lookup.video, addedBy);
    if (!kept.ok) return failure(kept.reason);
    onChange();
    return Response.json({ saved: kept.track, savedCount: saved.listFor(addedBy.seatId).length }, { status: 202 });
  }
  if (!added.ok) return failure(added.reason);

  onChange();
  const waiting = queue.tracks.filter((track) => track.addedBy.seatId === addedBy.seatId).length;
  return Response.json({ track: added.track, remainingAdds: MAX_QUEUED_PER_PERSON - waiting }, { status: 201 });
}

export function handleHostRemoveTrack(trackId: string, queue: TrackQueue, onChange: () => void): Response {
  if (!queue.removeAny(trackId)) return Response.json({ error: "That track is already gone." }, { status: 404 });
  onChange();
  return new Response(null, { status: 204 });
}

export function handleRemoveTrack(trackId: string, seatId: string, queue: TrackQueue, onChange: () => void): Response {
  if (!queue.remove(trackId, seatId)) {
    return Response.json({ error: "That track isn't yours to remove, or it's already gone." }, { status: 404 });
  }
  onChange();
  return new Response(null, { status: 204 });
}

export function handleRemoveSaved(trackId: string, seatId: string, saved: SavedForLater, onChange: () => void): Response {
  if (!saved.remove(trackId, seatId)) return Response.json({ error: "That song is no longer saved." }, { status: 404 });
  onChange();
  return new Response(null, { status: 204 });
}

const SWAP_FAILURES: Record<SwapFailure, { status: number; message: string }> = {
  "not-found": { status: 404, message: "That song has already moved or gone." },
  "in-queue": { status: 409, message: "That song is already in Up next or playing." },
  "nothing-saved": { status: 409, message: "There's nothing saved to swap in. Remove the song instead." },
};

export function swapResponse(result: SwapResult): Response {
  if (result.ok) return new Response(null, { status: 204 });
  const { status, message } = SWAP_FAILURES[result.reason];
  return Response.json({ error: message, reason: result.reason }, { status });
}

export type MoveTarget = { direction: "up" | "down" } | { index: number };

/** A move asks for a neighbouring swap, or a position counted from 1 as people see it. */
export async function readMoveTarget(request: Request): Promise<MoveTarget | null> {
  const body = (await request.json().catch(() => null)) as { direction?: unknown; position?: unknown } | null;
  if (body?.direction === "up" || body?.direction === "down") return { direction: body.direction };
  if (typeof body?.position === "number" && Number.isInteger(body.position) && body.position >= 1) {
    return { index: body.position - 1 };
  }
  return null;
}

export const BAD_MOVE_MESSAGE = "Say whether to move it up or down, or which position to move it to.";

export async function handleMoveSaved(
  request: Request,
  trackId: string,
  seatId: string,
  saved: SavedForLater,
  onChange: () => void,
): Promise<Response> {
  const target = await readMoveTarget(request);
  if (!target) return Response.json({ error: BAD_MOVE_MESSAGE }, { status: 400 });
  const moved = "index" in target ? saved.moveTo(trackId, seatId, target.index) : saved.move(trackId, seatId, target.direction);
  if (!moved) {
    return Response.json({ error: "That song can't move further." }, { status: 409 });
  }
  onChange();
  return new Response(null, { status: 204 });
}
