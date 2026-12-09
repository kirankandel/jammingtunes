import { MAX_QUEUED_PER_PERSON, type AddFailure, type QueuedTrack, type TrackQueue } from "./queue";
import { lookupVideo, parseVideoId, type LookupResult } from "./youtube";

type LookupFailure = Extract<LookupResult, { ok: false }>["reason"];

const FAILURES: Record<AddFailure | LookupFailure | "bad-link" | "now-playing", { status: number; message: string }> = {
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
