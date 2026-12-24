// Quizzes: several questions in a row against the clock, with a point for each right answer. The
// room plays together, so the right answer shows to everyone at once when a question's time is up,
// never earlier: the deck is on a screen the whole room can see.
import { randomUUID } from "node:crypto";
import { hasOutlived, isValidQuestion, type Answer } from "./polls";

export const MIN_QUIZ_QUESTIONS = 2;
export const MAX_QUIZ_QUESTIONS = 10;
export const QUIZ_SECONDS = [10, 15, 20, 30] as const;
export const MAX_KEPT_QUIZZES = 10;
// Long enough to unlock a phone and open the quiz.
export const STARTING_MS = 8_000;
// Long enough to read the answer and why.
export const ANSWER_SHOWN_MS = 6_000;

export interface QuizQuestion {
  question: string;
  options: string[];
  answer: Answer;
}

export interface QuizInput {
  questions: QuizQuestion[];
  seconds: number;
}

type Phase = "starting" | "question" | "answer" | "finished";

interface Player {
  name: string;
  // Question number → what they chose and how long they took.
  answers: Map<number, { option: number; ms: number }>;
}

interface Quiz {
  id: string;
  createdBy: { seatId: string; name: string };
  createdAt: number;
  questions: QuizQuestion[];
  seconds: number;
  phase: Phase;
  // The question being asked or answered; the last one once finished.
  index: number;
  phaseEndsAt: number | null;
  finishedAt: number | null;
  players: Map<string, Player>;
}

export interface Standing {
  name: string;
  points: number;
  isMe: boolean;
}

/** Shares its first fields with a poll's view, so lists and chat treat both the same way. */
export interface QuizView {
  id: string;
  kind: "quiz";
  question: string;
  createdBy: string;
  createdAt: number;
  closed: boolean;
  // Whether this person can answer the question on screen now.
  canVote: boolean;
  myVote: number | null;
  phase: Phase;
  // Server time; clients count down to it.
  endsAt: number | null;
  index: number;
  count: number;
  isMine: boolean;
  // null while starting and once finished. votes and answer stay null until the time is up.
  current: { question: string; options: { text: string; votes: number | null }[]; answer: Answer | null; answered: number } | null;
  points: number;
  // Best first; empty until the quiz has finished.
  standings: Standing[];
}

export interface QuizSnapshot extends Omit<Quiz, "players" | "finishedAt"> {
  // Missing in sessions saved before quizzes were cleared by age.
  finishedAt?: number | null;
  players: { seatId: string; name: string; answers: [number, { option: number; ms: number }][] }[];
}

export type QuizFailure = "invalid-count" | "invalid-seconds" | "invalid-quiz-question" | "one-open";
export type QuizCreateResult = { ok: true; quiz: QuizView } | { ok: false; reason: QuizFailure; index?: number };
export type QuizAnswerResult = "counted" | "unavailable" | "already-answered" | "own-question";

export class Quizzes {
  #quizzes: Quiz[] = [];
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  get hasOpen(): boolean {
    return this.#open() !== undefined;
  }

  /** When the running quiz next moves on by itself, or null without one. */
  get nextChangeAt(): number | null {
    return this.#open()?.phaseEndsAt ?? null;
  }

  has(quizId: string): boolean {
    return this.#quizzes.some((quiz) => quiz.id === quizId);
  }

  create(author: { seatId: string; name: string }, input: QuizInput): QuizCreateResult {
    const checked = checkQuiz(input);
    if (!checked.ok) return checked;
    if (this.hasOpen) return { ok: false, reason: "one-open" };

    const now = this.#now();
    const quiz: Quiz = {
      id: randomUUID(),
      createdBy: { ...author },
      createdAt: now,
      questions: checked.questions,
      seconds: input.seconds,
      phase: "starting",
      index: 0,
      phaseEndsAt: now + STARTING_MS,
      finishedAt: null,
      players: new Map(),
    };
    this.#quizzes = [...this.#quizzes, quiz].slice(-MAX_KEPT_QUIZZES);
    return { ok: true, quiz: toView(quiz, author.seatId) };
  }

  /** Takes one answer per person. index says which question it was for, so a late tap can't count for the next. */
  answer(quizId: string, person: { seatId: string; name: string }, index: number, option: number): QuizAnswerResult {
    const quiz = this.#quizzes.find((candidate) => candidate.id === quizId);
    const now = this.#now();
    if (!quiz || quiz.phase !== "question" || quiz.index !== index || quiz.phaseEndsAt! <= now) return "unavailable";
    if (!Number.isInteger(option) || option < 0 || option >= quiz.questions[index]!.options.length) return "unavailable";
    if (quiz.createdBy.seatId === person.seatId) return "own-question";
    const player = quiz.players.get(person.seatId) ?? { name: person.name, answers: new Map() };
    if (player.answers.has(index)) return "already-answered";
    player.name = person.name;
    player.answers.set(index, { option, ms: now - (quiz.phaseEndsAt! - quiz.seconds * 1000) });
    quiz.players.set(person.seatId, player);
    return "counted";
  }

  /**
   * Moves the running quiz on when its time is up, or as soon as everyone online has answered.
   * Returns it if it moved, else null.
   */
  advance(onlineSeatIds: ReadonlySet<string>): QuizView | null {
    const quiz = this.#open();
    if (!quiz) return null;
    const now = this.#now();
    if (quiz.phaseEndsAt! > now && !(quiz.phase === "question" && everyoneAnswered(quiz, onlineSeatIds))) return null;
    if (quiz.phase === "question") {
      quiz.phase = "answer";
      quiz.phaseEndsAt = now + ANSWER_SHOWN_MS;
    } else if (quiz.phase === "answer" && quiz.index === quiz.questions.length - 1) {
      finish(quiz, now);
    } else {
      if (quiz.phase === "answer") quiz.index++;
      quiz.phase = "question";
      quiz.phaseEndsAt = now + quiz.seconds * 1000;
    }
    return toView(quiz, null);
  }

  /** Ends the running quiz now, with the points so far. */
  end(quizId: string): QuizView | null {
    const quiz = this.#open();
    if (quiz?.id !== quizId) return null;
    finish(quiz, this.#now());
    return toView(quiz, null);
  }

  /** Drops quizzes that ended long enough ago; true when any went. */
  prune(): boolean {
    const now = this.#now();
    const kept = this.#quizzes.filter((quiz) => !hasOutlived(quiz.finishedAt, now));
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

  viewFor(seatId: string): QuizView[] {
    return this.#quizzes.map((quiz) => toView(quiz, seatId));
  }

  clear(): void {
    this.#quizzes = [];
  }

  // A quiz can't be picked up halfway after a restart, so only finished ones are kept.
  toSnapshot(): QuizSnapshot[] {
    return this.#quizzes
      .filter((quiz) => quiz.phase === "finished")
      .map((quiz) => ({ ...quiz, players: [...quiz.players].map(([seatId, { name, answers }]) => ({ seatId, name, answers: [...answers] })) }));
  }

  restore(snapshot: readonly QuizSnapshot[] = []): void {
    this.#quizzes = snapshot.slice(-MAX_KEPT_QUIZZES).map((quiz) => ({
      ...quiz,
      finishedAt: quiz.finishedAt ?? quiz.createdAt,
      players: new Map(quiz.players.map(({ seatId, name, answers }) => [seatId, { name, answers: new Map(answers) }])),
    }));
    this.prune();
  }

  #open(): Quiz | undefined {
    return this.#quizzes.find((quiz) => quiz.phase !== "finished");
  }
}

/** The questions trimmed and ready to ask, or what's wrong with them. Open quizzes follow the same rules. */
export function checkQuiz(input: QuizInput): { ok: true; questions: QuizQuestion[] } | { ok: false; reason: QuizFailure; index?: number } {
  if (input.questions.length < MIN_QUIZ_QUESTIONS || input.questions.length > MAX_QUIZ_QUESTIONS) return { ok: false, reason: "invalid-count" };
  if (!QUIZ_SECONDS.includes(input.seconds as (typeof QUIZ_SECONDS)[number])) return { ok: false, reason: "invalid-seconds" };
  const questions = input.questions.map(({ question, options, answer }) => ({
    question: question.trim(),
    options: options.map((option) => option.trim()),
    answer: { option: answer.option, explanation: answer.explanation.trim() },
  }));
  const invalid = questions.findIndex((question) => !isValidQuestion(question));
  return invalid === -1 ? { ok: true, questions } : { ok: false, reason: "invalid-quiz-question", index: invalid };
}

/** Most points first; a tie goes to whoever took less time over their right answers. */
export function rank(players: { id: string; name: string; points: number; ms: number }[], seatId: string | null): Standing[] {
  return [...players].sort((a, b) => b.points - a.points || a.ms - b.ms).map(({ id, name, points }) => ({ name, points, isMe: id === seatId }));
}

/** The chat line when a quiz ends. */
export function describeWinner(quiz: Pick<QuizView, "standings" | "count">): string {
  const [winner, second] = quiz.standings;
  if (!winner || winner.points === 0) return "Quiz finished: nobody scored.";
  const onTime = second?.points === winner.points ? ", the fastest" : "";
  return `Quiz finished: ${winner.name} won with ${winner.points} of ${quiz.count}${onTime}.`;
}

function finish(quiz: Quiz, now: number): void {
  quiz.phase = "finished";
  quiz.finishedAt = now;
  quiz.phaseEndsAt = null;
}

function everyoneAnswered(quiz: Quiz, onlineSeatIds: ReadonlySet<string>): boolean {
  const waitingFor = [...onlineSeatIds].filter((seatId) => seatId !== quiz.createdBy.seatId);
  return waitingFor.length > 0 && waitingFor.every((seatId) => quiz.players.get(seatId)?.answers.has(quiz.index));
}

function score(quiz: Quiz, player: Player): { points: number; ms: number } {
  // The question still being asked doesn't count yet: a point would say the answer was right.
  const settled = quiz.phase === "question" ? quiz.index : quiz.index + 1;
  let points = 0;
  let ms = 0;
  for (const [index, answer] of player.answers) {
    if (index >= settled || answer.option !== quiz.questions[index]!.answer.option) continue;
    points++;
    ms += answer.ms;
  }
  return { points, ms };
}

function standings(quiz: Quiz, seatId: string | null): Standing[] {
  return rank([...quiz.players].map(([id, player]) => ({ id, name: player.name, ...score(quiz, player) })), seatId);
}

function toView(quiz: Quiz, seatId: string | null): QuizView {
  const me = seatId === null ? undefined : quiz.players.get(seatId);
  const isMine = quiz.createdBy.seatId === seatId;
  const asking = quiz.phase === "question" || quiz.phase === "answer";
  const myVote = asking ? (me?.answers.get(quiz.index)?.option ?? null) : null;
  return {
    id: quiz.id,
    kind: "quiz",
    question: `Quiz, ${quiz.questions.length} questions`,
    createdBy: quiz.createdBy.name,
    createdAt: quiz.createdAt,
    closed: quiz.phase === "finished",
    canVote: quiz.phase === "question" && !isMine && myVote === null,
    myVote,
    phase: quiz.phase,
    endsAt: quiz.phaseEndsAt,
    index: quiz.index,
    count: quiz.questions.length,
    isMine,
    current: asking ? currentQuestion(quiz) : null,
    points: me ? score(quiz, me).points : 0,
    standings: quiz.phase === "finished" ? standings(quiz, seatId) : [],
  };
}

function currentQuestion(quiz: Quiz): QuizView["current"] {
  const { question, options, answer } = quiz.questions[quiz.index]!;
  const revealed = quiz.phase === "answer";
  const chosen = [...quiz.players.values()].flatMap((player) => player.answers.get(quiz.index)?.option ?? []);
  return {
    question,
    options: options.map((text, index) => ({ text, votes: revealed ? chosen.filter((option) => option === index).length : null })),
    answer: revealed ? answer : null,
    answered: chosen.length,
  };
}
