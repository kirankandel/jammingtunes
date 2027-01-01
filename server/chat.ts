// The room's chat. Messages are short, plain text and disappear after a few hours, so the log
// stays small enough to send whole to everyone whenever it changes.
import { randomUUID } from "node:crypto";
import type { BanterLine } from "./banter";

export const MAX_MESSAGE_LENGTH = 300;
export const MESSAGE_LIFETIME_MS = 8 * 60 * 60_000;
export const MAX_MESSAGES = 200;
export const MESSAGE_INTERVAL_MS = 1000;

export interface ChatMessage {
  id: string;
  seatId: string;
  name: string;
  text: string;
  at: number;
  // A room announcement about this person (seatId and name), not something they wrote; a poll
  // or quiz someone started (text is its question, or a quiz's length and how long it's open); or its result.
  // "banter" is a line teasing the host or a guest.
  kind?: "shout-out" | "banter" | "poll" | "quiz" | "poll-result";
  pollId?: string;
  // Banter only: the line as written, and whether someone has retired it since.
  line?: string;
  isRetired?: boolean;
}

export type PostResult = { ok: true; message: ChatMessage } | { ok: false; reason: "empty" | "too-long" | "too-fast" };

export class ChatLog {
  #messages: ChatMessage[] = [];
  readonly #lastPostAt = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get messages(): readonly ChatMessage[] {
    return this.#messages;
  }

  post(author: { seatId: string; name: string }, rawText: string): PostResult {
    const text = rawText.trim();
    if (!text) return { ok: false, reason: "empty" };
    if (text.length > MAX_MESSAGE_LENGTH) return { ok: false, reason: "too-long" };
    const now = this.#now();
    const last = this.#lastPostAt.get(author.seatId);
    if (last !== undefined && now - last < MESSAGE_INTERVAL_MS) return { ok: false, reason: "too-fast" };
    this.#lastPostAt.set(author.seatId, now);
    this.prune();
    const message = { id: randomUUID(), seatId: author.seatId, name: author.name, text, at: now };
    this.#messages = [...this.#messages, message].slice(-MAX_MESSAGES);
    return { ok: true, message };
  }

  // Announcements come from the room, not a person typing, so they skip the rate limit.
  postShoutOut(subject: { seatId: string; name: string }, text: string): ChatMessage {
    this.prune();
    const message: ChatMessage = { id: randomUUID(), seatId: subject.seatId, name: subject.name, text, at: this.#now(), kind: "shout-out" };
    this.#messages = [...this.#messages, message].slice(-MAX_MESSAGES);
    return message;
  }

  // Under the guest it's about, so it goes with their messages if they're blocked.
  postBanter({ text, line, about }: BanterLine): ChatMessage {
    const { seatId, name } = about ?? { seatId: "host", name: "Host" };
    return this.#announce({ seatId, name, text, line, kind: "banter" });
  }

  /** Marks every message that used this line, so nobody is asked about it twice. */
  setLineRetired(line: string, isRetired: boolean): void {
    this.#messages = this.#messages.map((message) => (message.line === line ? { ...message, isRetired } : message));
  }

  // A poll's place in the conversation; its options and votes travel separately, per person.
  postPoll(author: { seatId: string; name: string }, pollId: string, question: string): ChatMessage {
    return this.#announce({ seatId: author.seatId, name: author.name, text: question, kind: "poll", pollId });
  }

  postQuiz(author: { seatId: string; name: string }, quizId: string, about: string): ChatMessage {
    return this.#announce({ seatId: author.seatId, name: author.name, text: about, kind: "quiz", pollId: quizId });
  }

  postPollResult(pollId: string, text: string): ChatMessage {
    return this.#announce({ seatId: "host", name: "Host", text, kind: "poll-result", pollId });
  }

  #announce(fields: Omit<ChatMessage, "id" | "at">): ChatMessage {
    this.prune();
    const message: ChatMessage = { id: randomUUID(), at: this.#now(), ...fields };
    this.#messages = [...this.#messages, message].slice(-MAX_MESSAGES);
    return message;
  }

  remove(id: string): boolean {
    return this.#keep((message) => message.id !== id);
  }

  removeAllBy(seatId: string): boolean {
    return this.#keep((message) => message.seatId !== seatId);
  }

  /** Drops messages older than their lifetime; true when any went. */
  prune(): boolean {
    const cutoff = this.#now() - MESSAGE_LIFETIME_MS;
    return this.#keep((message) => message.at > cutoff);
  }

  clear(): void {
    this.#messages = [];
    this.#lastPostAt.clear();
  }

  toSnapshot(): ChatMessage[] {
    return [...this.#messages];
  }

  restore(messages: ChatMessage[] | undefined): void {
    this.#messages = (messages ?? []).slice(-MAX_MESSAGES);
    this.prune();
  }

  #keep(predicate: (message: ChatMessage) => boolean): boolean {
    const kept = this.#messages.filter(predicate);
    if (kept.length === this.#messages.length) return false;
    this.#messages = kept;
    return true;
  }
}
