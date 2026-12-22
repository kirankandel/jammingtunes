// Types for rounds.js, which runs in the browser and is unit-tested from server/rounds.test.ts.
import type { QueueOrder } from "../../server/queue";

export const LATER: string;

export function hasRounds(order: QueueOrder): boolean;

export function groupByRound<T extends { addedBy: { seatId: string } }>(
  queue: readonly T[],
  playingSeatId: string | null,
  order: QueueOrder,
): { title: string | null; tracks: T[] }[];
