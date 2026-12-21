// Switching a song between Up next and its owner's saved list. A saved song only exists while its
// owner's Up next is full (the refill fills any free slot), so both directions are swaps.
import type { QueuedTrack, TrackQueue } from "./queue";
import type { RefillResult, SavedForLater } from "./saved";

export type SwapFailure = "not-found" | "in-queue" | "nothing-saved";
export type SwapResult = { ok: true } | { ok: false; reason: SwapFailure };

/**
 * A saved song takes the place of its owner's last song in Up next, which goes to the front of
 * their saved list. With a free slot, the saved song simply goes in.
 */
export function savedToQueue(queue: TrackQueue, saved: SavedForLater, trackId: string, seatId: string, playing: QueuedTrack | null): SwapResult {
  const track = saved.listFor(seatId).find((waiting) => waiting.id === trackId);
  if (!track) return { ok: false, reason: "not-found" };
  // Someone else's copy queued or playing: going in would be refused as a duplicate.
  if (track.videoId === playing?.videoId || queue.tracks.some((queued) => queued.videoId === track.videoId)) {
    return { ok: false, reason: "in-queue" };
  }
  const playingSeatId = playing?.addedBy.seatId ?? null;
  const first = queue.add(track, track.addedBy, playingSeatId);
  if (!first.ok && first.reason !== "too-many-queued") return { ok: false, reason: "in-queue" };
  saved.remove(track.id, seatId);
  if (first.ok) return { ok: true };

  const bumped = queue.tracks.findLast((queued) => queued.addedBy.seatId === seatId)!;
  queue.remove(bumped.id, seatId);
  queue.add(track, track.addedBy, playingSeatId);
  saved.putFirst(bumped);
  return { ok: true };
}

/**
 * A song in Up next swaps with its owner's first saved song: that one goes in through the refill,
 * then this one goes to the front of the saved list, as the next of theirs to go back in.
 */
export function queueToSaved(
  queue: TrackQueue,
  saved: SavedForLater,
  trackId: string,
  seatId: string,
  refill: () => RefillResult | void,
): SwapResult {
  const track = queue.tracks.find((queued) => queued.id === trackId && queued.addedBy.seatId === seatId);
  if (!track) return { ok: false, reason: "not-found" };
  if (saved.listFor(seatId).length === 0) return { ok: false, reason: "nothing-saved" };
  queue.remove(track.id, seatId);
  refill();
  saved.putFirst(track);
  return { ok: true };
}
