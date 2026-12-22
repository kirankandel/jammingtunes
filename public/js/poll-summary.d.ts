// Types for poll-summary.js, which runs in the browser and is unit-tested from server/poll-summary.test.ts.
import type { PollView } from "../../server/polls";

export function optionLetter(index: number): string;
/** An option the way people call it out: "B. 1975". */
export function lettered(poll: Pick<PollView, "options">, index: number): string;
/** Whole percent of the votes; 0 when there are none. */
export function sharePercent(votes: number, total: number): number;
/** One line on how a closed poll went. */
export function summarisePoll(poll: PollView): string;
