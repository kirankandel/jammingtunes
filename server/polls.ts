// Polls: the room deciding something together ("90s or Bollywood next?"). One is open at a time.
// Who voted for what stays on the server, so people can change their vote; everyone else sees
// only the counts. Closed polls are kept for a while so their chat message still shows a result.
// A question is a poll with a right answer: the first answer is final, and what's right stays on
// the server until a person has answered or the question closes.
import { randomUUID } from "node:crypto";
import { MESSAGE_LIFETIME_MS } from "./chat";

export const MAX_QUESTION_LENGTH = 120;
export const MAX_OPTION_LENGTH = 60;
export const MAX_EXPLANATION_LENGTH = 200;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const POLL_DURATIONS_MINUTES = [2, 5, 10] as const;
// Enough to cover the chat a guest can still scroll back through.
export const MAX_KEPT_POLLS = 20;

// Counted from when a poll or quiz closed. The same as chat, so a message there never outlives its poll.
export const CLOSED_POLL_LIFETIME_MS = MESSAGE_LIFETIME_MS;

/** Whether something that closed then has been kept long enough. Open ones, with null, never have. */
export function hasOutlived(closedAt: number | null, now: number): boolean {
  return closedAt !== null && closedAt <= now - CLOSED_POLL_LIFETIME_MS;
}

export type PollDuration = (typeof POLL_DURATIONS_MINUTES)[number] | null;

/** What makes a poll a question: the right option, and why. The explanation may be empty. */
export interface Answer {
  option: number;
  explanation: string;
}

export interface PollInput {
  question: string;
  options: string[];
  // null: open until the host closes it.
  minutes: PollDuration;
  // null for a poll, where no option is right.
  answer: Answer | null;
}

interface Poll {
  id: string;
  question: string;
  options: string[];
  createdBy: { seatId: string; name: string };
  createdAt: number;
  closesAt: number | null;
  closedAt: number | null;
  answer: Answer | null;
  // seatId → index of the option they chose.
  votes: Map<string, number>;
}

export interface PollView {
  id: string;
  question: string;
  kind: "poll" | "question";
  // votes is null while a question is open: the counts would give the answer away.
  options: { text: string; votes: number | null }[];
  totalVotes: number;
  createdBy: string;
  createdAt: number;
  closesAt: number | null;
  closed: boolean;
  // This person's choice, or null; never anyone else's.
  myVote: number | null;
  // Whoever asked a question knows the answer, so they can't answer it.
  canVote: boolean;
  // A question's answer, once this person has answered or it has closed.
  answer: Answer | null;
}

export interface PollSnapshot extends Omit<Poll, "votes" | "answer"> {
  votes: Record<string, number>;
  // Missing in sessions saved before questions existed.
  answer?: Answer | null;
}

export type CreateFailure = "invalid-question" | "invalid-options" | "invalid-duration" | "invalid-answer" | "one-open";
export type CreateResult = { ok: true; poll: PollView } | { ok: false; reason: CreateFailure };

export type VoteResult = "counted" | "unavailable" | "already-answered" | "own-question";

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
    const answer = input.answer && { option: input.answer.option, explanation: input.answer.explanation.trim() };
    if (answer && !validAnswer(answer, options)) return { ok: false, reason: "invalid-answer" };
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
      answer,
      votes: new Map(),
    };
    this.#polls = [...this.#polls, poll].slice(-MAX_KEPT_POLLS);
    return { ok: true, poll: toView(poll, author.seatId) };
  }

  /** Records a vote. Poll votes can change until it closes; a question takes one answer per person. */
  vote(pollId: string, seatId: string, option: number): VoteResult {
    const poll = this.#polls.find((candidate) => candidate.id === pollId);
    if (!poll || poll.closedAt !== null || !Number.isInteger(option) || option < 0 || option >= poll.options.length) return "unavailable";
    if (poll.answer && poll.createdBy.seatId === seatId) return "own-question";
    if (poll.answer && poll.votes.has(seatId)) return "already-answered";
    poll.votes.set(seatId, option);
    return "counted";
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

  /** Drops polls that closed long enough ago; true when any went. */
  prune(): boolean {
    const now = this.#now();
    const kept = this.#polls.filter((poll) => !hasOutlived(poll.closedAt, now));
    if (kept.length === this.#polls.length) return false;
    this.#polls = kept;
    return true;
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
      answer: poll.answer ?? null,
      // A vote for an option that isn't there (a damaged file) would break the counts.
      votes: new Map(Object.entries(poll.votes).filter(([, option]) => Number.isInteger(option) && option >= 0 && option < poll.options.length)),
    }));
    this.prune();
  }

  #openPoll(): Poll | undefined {
    return this.#polls.find((poll) => poll.closedAt === null);
  }
}

/** The chat line when a poll closes: the winner, a tie, or nobody voting; for a question, the answer. */
export function describeResult(poll: PollView): string {
  if (poll.answer) return describeAnswer(poll, poll.answer);
  if (poll.totalVotes === 0) return `Poll closed: “${poll.question}” got no votes.`;
  const top = Math.max(...poll.options.map((option) => option.votes ?? 0));
  const winners = poll.options.filter((option) => option.votes === top).map((option) => option.text);
  const votes = top === 1 ? "1 vote" : `${top} votes`;
  if (winners.length === 1) return `Poll closed: ${winners[0]} won (${votes}).`;
  return `Poll closed: a tie between ${winners.join(" and ")} (${votes} each).`;
}

function describeAnswer(poll: PollView, answer: Answer): string {
  const { text, votes } = poll.options[answer.option]!;
  const score = poll.totalVotes === 0 ? "Nobody answered." : `${votes ?? 0} of ${poll.totalVotes} got it right.`;
  return `Question closed: the answer to “${poll.question}” is ${text}. ${score}`;
}

/** A quiz's questions follow the same rules as one asked on its own. Expects trimmed text. */
export function isValidQuestion({ question, options, answer }: { question: string; options: string[]; answer: Answer }): boolean {
  return question.length > 0 && question.length <= MAX_QUESTION_LENGTH && validOptions(options) && validAnswer(answer, options);
}

function validAnswer(answer: Answer, options: string[]): boolean {
  return Number.isInteger(answer.option) && answer.option >= 0 && answer.option < options.length && answer.explanation.length <= MAX_EXPLANATION_LENGTH;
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
  const closed = poll.closedAt !== null;
  const myVote = seatId === null ? null : (poll.votes.get(seatId) ?? null);
  const hideCounts = poll.answer !== null && !closed;
  return {
    id: poll.id,
    kind: poll.answer ? "question" : "poll",
    question: poll.question,
    options: poll.options.map((text, index) => ({ text, votes: hideCounts ? null : counts[index]! })),
    totalVotes: poll.votes.size,
    createdBy: poll.createdBy.name,
    createdAt: poll.createdAt,
    closesAt: poll.closesAt,
    closed,
    myVote,
    canVote: !closed && (poll.answer === null || (myVote === null && poll.createdBy.seatId !== seatId)),
    answer: closed || myVote !== null ? poll.answer : null,
  };
}
