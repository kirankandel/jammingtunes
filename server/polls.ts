// Polls: the room deciding something together ("90s or Bollywood next?"). One is open at a time.
// Who voted for what stays on the server, so people can change their vote; everyone else sees
// only the counts. Closed polls are kept for a while so their chat message still shows a result.
import { randomUUID } from "node:crypto";

export const MAX_QUESTION_LENGTH = 120;
export const MAX_OPTION_LENGTH = 60;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const POLL_DURATIONS_MINUTES = [2, 5, 10] as const;
// Enough to cover the chat a guest can still scroll back through.
export const MAX_KEPT_POLLS = 20;

export type PollDuration = (typeof POLL_DURATIONS_MINUTES)[number] | null;

export interface PollInput {
  question: string;
  options: string[];
  // null: open until the host closes it.
  minutes: PollDuration;
}

interface Poll {
  id: string;
  question: string;
  options: string[];
  createdBy: { seatId: string; name: string };
  createdAt: number;
  closesAt: number | null;
  closedAt: number | null;
  // seatId → index of the option they chose.
  votes: Map<string, number>;
}

export interface PollView {
  id: string;
  question: string;
  options: { text: string; votes: number }[];
  totalVotes: number;
  createdBy: string;
  closesAt: number | null;
  closed: boolean;
  // This person's choice, or null; never anyone else's.
  myVote: number | null;
}

export interface PollSnapshot extends Omit<Poll, "votes"> {
  votes: Record<string, number>;
}

export type CreateFailure = "invalid-question" | "invalid-options" | "invalid-duration" | "one-open";
export type CreateResult = { ok: true; poll: PollView } | { ok: false; reason: CreateFailure };

export function isPollDuration(value: unknown): value is PollDuration {
  return value === null || POLL_DURATIONS_MINUTES.includes(value as (typeof POLL_DURATIONS_MINUTES)[number]);
}

export class Polls {
  #polls: Poll[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get open(): PollView | null {
    const poll = this.#openPoll();
    return poll ? toView(poll, null) : null;
  }

  create(author: { seatId: string; name: string }, input: PollInput): CreateResult {
    const question = input.question.trim();
    if (!question || question.length > MAX_QUESTION_LENGTH) return { ok: false, reason: "invalid-question" };
    const options = input.options.map((option) => option.trim());
    if (!validOptions(options)) return { ok: false, reason: "invalid-options" };
    if (!isPollDuration(input.minutes)) return { ok: false, reason: "invalid-duration" };
    if (this.#openPoll()) return { ok: false, reason: "one-open" };

    const now = this.#now();
    const poll: Poll = {
      id: randomUUID(),
      question,
      options,
      createdBy: { ...author },
      createdAt: now,
      closesAt: input.minutes === null ? null : now + input.minutes * 60_000,
      closedAt: null,
      votes: new Map(),
    };
    this.#polls = [...this.#polls, poll].slice(-MAX_KEPT_POLLS);
    return { ok: true, poll: toView(poll, author.seatId) };
  }

  /** Records or changes a vote. False if the poll is closed or gone, or the option doesn't exist. */
  vote(pollId: string, seatId: string, option: number): boolean {
    const poll = this.#polls.find((candidate) => candidate.id === pollId);
    if (!poll || poll.closedAt !== null || !Number.isInteger(option) || option < 0 || option >= poll.options.length) return false;
    poll.votes.set(seatId, option);
    return true;
  }

  /** Closes an open poll now. Returns it, for the result announcement, or null if it wasn't open. */
  close(pollId: string): PollView | null {
    const poll = this.#polls.find((candidate) => candidate.id === pollId && candidate.closedAt === null);
    if (!poll) return null;
    poll.closedAt = this.#now();
    return toView(poll, null);
  }

  /** Closes any poll whose time is up; returns those it closed. */
  closeExpired(): PollView[] {
    const now = this.#now();
    const expired = this.#polls.filter((poll) => poll.closedAt === null && poll.closesAt !== null && poll.closesAt <= now);
    for (const poll of expired) poll.closedAt = now;
    return expired.map((poll) => toView(poll, null));
  }

  // Used on ban, like chat: a banned person's votes stop counting.
  removeVotesBy(seatId: string): boolean {
    let changed = false;
    for (const poll of this.#polls) changed = poll.votes.delete(seatId) || changed;
    return changed;
  }

  /** Every kept poll as this person sees it: counts for all, and only their own vote. */
  viewFor(seatId: string): PollView[] {
    return this.#polls.map((poll) => toView(poll, seatId));
  }

  clear(): void {
    this.#polls = [];
  }

  toSnapshot(): PollSnapshot[] {
    return this.#polls.map((poll) => ({ ...poll, votes: Object.fromEntries(poll.votes) }));
  }

  restore(snapshot: readonly PollSnapshot[] = []): void {
    this.#polls = snapshot.slice(-MAX_KEPT_POLLS).map((poll) => ({
      ...poll,
      // A vote for an option that isn't there (a damaged file) would break the counts.
      votes: new Map(Object.entries(poll.votes).filter(([, option]) => Number.isInteger(option) && option >= 0 && option < poll.options.length)),
    }));
  }

  #openPoll(): Poll | undefined {
    return this.#polls.find((poll) => poll.closedAt === null);
  }
}

/** The chat line when a poll closes: the winner, a tie, or nobody voting. */
export function describeResult(poll: PollView): string {
  if (poll.totalVotes === 0) return `Poll closed: “${poll.question}” got no votes.`;
  const top = Math.max(...poll.options.map((option) => option.votes));
  const winners = poll.options.filter((option) => option.votes === top).map((option) => option.text);
  const votes = top === 1 ? "1 vote" : `${top} votes`;
  if (winners.length === 1) return `Poll closed: ${winners[0]} won (${votes}).`;
  return `Poll closed: a tie between ${winners.join(" and ")} (${votes} each).`;
}

function validOptions(options: string[]): boolean {
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) return false;
  if (options.some((option) => !option || option.length > MAX_OPTION_LENGTH)) return false;
  // Two identical options would split the same vote.
  return new Set(options.map((option) => option.toLowerCase())).size === options.length;
}

function toView(poll: Poll, seatId: string | null): PollView {
  const counts = poll.options.map(() => 0);
  for (const option of poll.votes.values()) counts[option]!++;
  return {
    id: poll.id,
    question: poll.question,
    options: poll.options.map((text, index) => ({ text, votes: counts[index]! })),
    totalVotes: poll.votes.size,
    createdBy: poll.createdBy.name,
    closesAt: poll.closesAt,
    closed: poll.closedAt !== null,
    myVote: seatId === null ? null : (poll.votes.get(seatId) ?? null),
  };
}
