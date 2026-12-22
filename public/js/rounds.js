// Splits Up next into the rounds people take turns in, for the headings on the guest page.

export const LATER = "Later";
const ROUND_TITLES = ["This round", "Next round", LATER];
const ROUND_ORDERS = new Set(["fair", "vote"]);

/** Whether people take turns in this order, one song each per round. */
export function hasRounds(order) {
  return ROUND_ORDERS.has(order);
}

/**
 * Counts rounds the way server/queue.ts does: the playing song is its owner's turn for this round.
 * The groups always follow play order, so a song the host moved never sits under an earlier heading.
 */
export function groupByRound(queue, playingSeatId, order) {
  if (queue.length === 0) return [];
  if (!hasRounds(order)) return [{ title: null, tracks: [...queue] }];

  const songsSoFar = new Map(playingSeatId ? [[playingSeatId, 1]] : []);
  const groups = [];
  let latestRound = 0;
  for (const track of queue) {
    const owner = track.addedBy.seatId;
    const round = songsSoFar.get(owner) ?? 0;
    songsSoFar.set(owner, round + 1);
    latestRound = Math.max(latestRound, round);

    const title = ROUND_TITLES[Math.min(latestRound, ROUND_TITLES.length - 1)];
    if (groups.at(-1)?.title !== title) groups.push({ title, tracks: [] });
    groups.at(-1).tracks.push(track);
  }
  return groups;
}
