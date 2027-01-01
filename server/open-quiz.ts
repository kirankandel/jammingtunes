// Open quizzes: the same questions as a live quiz, but each person plays when it suits them while it
// stays open. Everyone has their own clock, which starts when a question is shown to them. Right
// answers stay on the server until the quiz closes, so whoever finishes first can't pass them on.
import { randomUUID } from "node:crypto";
import { hasOutlived, type Answer } from "./polls";
import { checkQuiz, rank, type QuizAnswerResult, type QuizFailure, type QuizInput, type QuizQuestion, type Standing } from "./quiz";

export const OPEN_QUIZ_MINUTES = [10, 15, 30, 60, 120] as const;
export const MAX_KEPT_OPEN_QUIZZES = 10;
// Once time is up, how long the quiz waits for someone between two questions. Their page opens the
// next one after a second, so anyone slower has left.
export const MOVING_ON_MS = 5_000;

export interface OpenQuizInput extends QuizInput {
  // null: open until the host closes it.
  minutes: number | null;
}

// A question as one person met it. Without an option, they're still on it or ran out of time.
interface Turn {
  shownAt: number;
  answer: { option: number; ms: number } | null;
}

interface Player {
  name: string;
  // In the order of the questions; the next one to show is the one after the last.
  turns: Turn[];
}

interface OpenQuiz {
  id: string;
  createdBy: { seatId: string; name: string };
  createdAt: number;
  questions: QuizQuestion[];
  seconds: number;
  closesAt: number | null;
  closedAt: number | null;
  players: Map<string, Player>;
}

/** Shares its first fields with a poll's view, so lists and chat treat both the same way. */
export interface OpenQuizView {
  id: string;
  kind: "open-quiz";
  question: string;
  createdBy: string;
  createdAt: number;
  closesAt: number | null;
  closed: boolean;
  // Time is up, but people who were playing may finish.
  closing: boolean;
  // Whether this person still has questions to play.
  canVote: boolean;
  myVote: null;
  isMine: boolean;
  count: number;
  seconds: number;
  // The question on this person's screen, or else the next one; count once they've had them all.
  index: number;
  current: { question: string; options: string[]; endsAt: number } | null;
  // Whether time ran out on the question before this one.
  ranOut: boolean;
  isDone: boolean;
  // null until this person has had every question, or it has closed.
  points: number | null;
  started: number;
  finished: number;
  // Both empty until it has closed.
  standings: Standing[];
  review: { question: string; options: { text: string; votes: number }[]; answer: Answer; answered: number; myVote: number | null }[];
}

export interface OpenQuizSnapshot extends Omit<OpenQuiz, "players"> {
  players: ({ seatId: string } & Player)[];
}

export type OpenQuizCreateResult = { ok: true; quiz: OpenQuizView } | { ok: false; reason: QuizFailure | "invalid-minutes"; index?: number };

export class OpenQuizzes {
  #quizzes: OpenQuiz[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  has(quizId: string): boolean {
    return this.#find(quizId) !== undefined;
  }

  create(author: { seatId: string; name: string }, input: OpenQuizInput): OpenQuizCreateResult {
    const checked = checkQuiz(input);
    if (!checked.ok) return checked;
    if (input.minutes !== null && !OPEN_QUIZ_MINUTES.includes(input.minutes as (typeof OPEN_QUIZ_MINUTES)[number])) return { ok: false, reason: "invalid-minutes" };
    if (this.#open()) return { ok: false, reason: "one-open" };

    const now = this.#now();
    const quiz: OpenQuiz = {
      id: randomUUID(),
      createdBy: { ...author },
      createdAt: now,
      questions: checked.questions,
      seconds: input.seconds,
      closesAt: input.minutes === null ? null : now + input.minutes * 60_000,
      closedAt: null,
      players: new Map(),
    };
    this.#quizzes = [...this.#quizzes, quiz].slice(-MAX_KEPT_OPEN_QUIZZES);
    return { ok: true, quiz: this.#view(quiz, author.seatId) };
  }

  /** Shows this person their next question and starts its clock. index guards against a double tap skipping one. */
  showNext(quizId: string, person: { seatId: string; name: string }, index: number): QuizAnswerResult {
    const quiz = this.#playable(quizId, person.seatId);
    if (!quiz) return "unavailable";
    if (quiz.createdBy.seatId === person.seatId) return "own-question";
    const player = quiz.players.get(person.seatId) ?? { name: person.name, turns: [] };
    if (player.turns.length !== index || index >= quiz.questions.length || this.#turnInProgress(quiz, player)) return "unavailable";
    player.name = person.name;
    player.turns.push({ shownAt: this.#now(), answer: null });
    quiz.players.set(person.seatId, player);
    return "counted";
  }

  answer(quizId: string, person: { seatId: string; name: string }, index: number, option: number): QuizAnswerResult {
    const quiz = this.#playable(quizId, person.seatId);
    const player = quiz?.players.get(person.seatId);
    if (!quiz || !player) return "unavailable";
    if (player.turns[index]?.answer) return "already-answered";
    const turn = this.#turnInProgress(quiz, player);
    if (!turn || index !== player.turns.length - 1) return "unavailable";
    if (!Number.isInteger(option) || option < 0 || option >= quiz.questions[index]!.options.length) return "unavailable";
    turn.answer = { option, ms: this.#now() - turn.shownAt };
    return "counted";
  }

  /** When something next changes by itself: someone's time runs out, or a quiz closes. */
  get nextChangeAt(): number | null {
    const quiz = this.#open();
    if (!quiz) return null;
    const closing = this.#isClosing(quiz);
    const times = [...quiz.players.values()].flatMap((player) => {
      const turn = this.#turnInProgress(quiz, player);
      if (turn) return [turnEndsAt(quiz, turn)];
      return closing && this.#isPlaying(quiz, player) ? [turnEndsAt(quiz, player.turns.at(-1)!) + MOVING_ON_MS] : [];
    });
    if (quiz.closesAt !== null && (!closing || times.length === 0)) times.push(quiz.closesAt);
    return times.length === 0 ? null : Math.min(...times);
  }

  /** Closes the quiz if its time is up and nobody is still playing. Returns it if so, else null. */
  closeExpired(): OpenQuizView | null {
    const quiz = this.#open();
    if (!quiz || !this.#isClosing(quiz)) return null;
    return [...quiz.players.values()].some((player) => this.#isPlaying(quiz, player)) ? null : this.end(quiz.id);
  }

  /** Closes the quiz now, with the points so far. */
  end(quizId: string): OpenQuizView | null {
    const quiz = this.#open();
    if (quiz?.id !== quizId) return null;
    quiz.closedAt = this.#now();
    return this.#view(quiz, null);
  }

  /** Drops quizzes that ended long enough ago; true when any went. */
  prune(): boolean {
    const now = this.#now();
    const kept = this.#quizzes.filter((quiz) => !hasOutlived(quiz.closedAt, now));
    if (kept.length === this.#quizzes.length) return false;
    this.#quizzes = kept;
    return true;
  }

  // Used on ban, as with votes: a banned person leaves the standings.
  removePlayer(seatId: string): boolean {
    let changed = false;
    for (const quiz of this.#quizzes) changed = quiz.players.delete(seatId) || changed;
    return changed;
  }

  viewFor(seatId: string): OpenQuizView[] {
    return this.#quizzes.map((quiz) => this.#view(quiz, seatId));
  }

  clear(): void {
    this.#quizzes = [];
  }

  // Unlike a live quiz, one still open is kept: people may have hours left to play it.
  toSnapshot(): OpenQuizSnapshot[] {
    return this.#quizzes.map((quiz) => ({ ...quiz, players: [...quiz.players].map(([seatId, player]) => ({ seatId, ...player })) }));
  }

  restore(snapshot: readonly OpenQuizSnapshot[] = []): void {
    this.#quizzes = snapshot.slice(-MAX_KEPT_OPEN_QUIZZES).map((quiz) => ({
      ...quiz,
      players: new Map(quiz.players.map(({ seatId, ...player }) => [seatId, player])),
    }));
    this.prune();
  }

  #find(quizId: string): OpenQuiz | undefined {
    return this.#quizzes.find((quiz) => quiz.id === quizId);
  }

  #open(): OpenQuiz | undefined {
    return this.#quizzes.find((quiz) => quiz.closedAt === null);
  }

  #playable(quizId: string, seatId: string): OpenQuiz | null {
    const quiz = this.#find(quizId);
    return quiz && this.#mayPlay(quiz, quiz.players.get(seatId)) ? quiz : null;
  }

  // Once time is up, only those already playing may go on.
  #mayPlay(quiz: OpenQuiz, player: Player | undefined): boolean {
    if (quiz.closedAt !== null) return false;
    return !this.#isClosing(quiz) || (player !== undefined && this.#isPlaying(quiz, player));
  }

  #isClosing(quiz: OpenQuiz): boolean {
    return quiz.closedAt === null && quiz.closesAt !== null && quiz.closesAt <= this.#now();
  }

  /** On a question, or about to be shown the next one. */
  #isPlaying(quiz: OpenQuiz, player: Player): boolean {
    if (this.#isDone(quiz, player)) return false;
    const turn = player.turns.at(-1);
    return turn !== undefined && turnEndsAt(quiz, turn) + MOVING_ON_MS > this.#now();
  }

  #turnInProgress(quiz: OpenQuiz, player: Player): Turn | null {
    const turn = player.turns.at(-1);
    return turn && !turn.answer && turnEndsAt(quiz, turn) > this.#now() ? turn : null;
  }

  #isDone(quiz: OpenQuiz, player: Player): boolean {
    return player.turns.length === quiz.questions.length && !this.#turnInProgress(quiz, player);
  }

  #view(quiz: OpenQuiz, seatId: string | null): OpenQuizView {
    const me = seatId === null ? undefined : quiz.players.get(seatId);
    const closed = quiz.closedAt !== null;
    const isMine = quiz.createdBy.seatId === seatId;
    const turn = me && !closed ? this.#turnInProgress(quiz, me) : null;
    const isDone = me !== undefined && this.#isDone(quiz, me);
    const index = (me?.turns.length ?? 0) - (turn ? 1 : 0);
    const players = [...quiz.players];
    return {
      id: quiz.id,
      kind: "open-quiz",
      question: `Open quiz, ${quiz.questions.length} questions`,
      createdBy: quiz.createdBy.name,
      createdAt: quiz.createdAt,
      closesAt: quiz.closesAt,
      closed,
      closing: this.#isClosing(quiz),
      canVote: !isMine && !isDone && this.#mayPlay(quiz, me),
      myVote: null,
      isMine,
      count: quiz.questions.length,
      seconds: quiz.seconds,
      index,
      current: turn && { question: quiz.questions[index]!.question, options: quiz.questions[index]!.options, endsAt: turnEndsAt(quiz, turn) },
      ranOut: !turn && me?.turns.at(-1)?.answer === null,
      isDone,
      points: me && (isDone || closed) ? score(quiz, me).points : null,
      started: players.length,
      finished: players.filter(([, player]) => this.#isDone(quiz, player)).length,
      standings: closed ? rank(players.map(([id, player]) => ({ id, name: player.name, ...score(quiz, player) })), seatId) : [],
      review: closed ? review(quiz, me) : [],
    };
  }
}

function turnEndsAt(quiz: OpenQuiz, { shownAt, answer }: Turn): number {
  return shownAt + (answer ? answer.ms : quiz.seconds * 1000);
}

function score(quiz: OpenQuiz, player: Player): { points: number; ms: number } {
  const right = player.turns.flatMap(({ answer }, index) => (answer && answer.option === quiz.questions[index]!.answer.option ? [answer.ms] : []));
  return { points: right.length, ms: right.reduce((total, ms) => total + ms, 0) };
}

function review(quiz: OpenQuiz, me: Player | undefined): OpenQuizView["review"] {
  return quiz.questions.map(({ question, options, answer }, index) => {
    const chosen = [...quiz.players.values()].flatMap((player) => player.turns[index]?.answer?.option ?? []);
    return {
      question,
      options: options.map((text, option) => ({ text, votes: chosen.filter((choice) => choice === option).length })),
      answer,
      answered: chosen.length,
      myVote: me?.turns[index]?.answer?.option ?? null,
    };
  });
}
