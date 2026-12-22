import type { App } from "./app";
import {
  isPollDuration,
  MAX_EXPLANATION_LENGTH,
  MAX_OPTIONS,
  MAX_OPTION_LENGTH,
  MAX_QUESTION_LENGTH,
  MIN_OPTIONS,
  type Answer,
  type CreateFailure,
  type PollInput,
  type VoteResult,
} from "./polls";
import type { OpenQuizCreateResult } from "./open-quiz";
import { MAX_QUIZ_QUESTIONS, MIN_QUIZ_QUESTIONS, type QuizAnswerResult, type QuizCreateResult, type QuizFailure, type QuizInput } from "./quiz";

const CREATE_FAILURES: Record<CreateFailure, { status: number; message: string }> = {
  "invalid-question": { status: 400, message: `Ask a question of up to ${MAX_QUESTION_LENGTH} characters.` },
  "invalid-options": {
    status: 400,
    message: `Give ${MIN_OPTIONS} to ${MAX_OPTIONS} different options, each up to ${MAX_OPTION_LENGTH} characters.`,
  },
  "invalid-duration": { status: 400, message: "Choose how long it stays open." },
  "invalid-answer": { status: 400, message: `Mark the right option, and keep the explanation to ${MAX_EXPLANATION_LENGTH} characters.` },
  "one-open": { status: 409, message: "There's already something open for the room. Close it first." },
};

const VOTE_FAILURES: Record<Exclude<VoteResult, "counted">, string> = {
  unavailable: "That poll has closed.",
  "already-answered": "You've already answered. The first answer counts.",
  "own-question": "You asked this one, so you can't answer it.",
};

/** The answer that makes a poll a question: null without one, undefined if it's malformed. */
function readAnswer(value: unknown): Answer | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object") return undefined;
  const { option, explanation = "" } = value as Record<string, unknown>;
  return typeof option === "number" && typeof explanation === "string" ? { option, explanation } : undefined;
}

function readPollInput(body: unknown): PollInput | null {
  if (!body || typeof body !== "object") return null;
  const { question, options, minutes } = body as Record<string, unknown>;
  if (typeof question !== "string" || !Array.isArray(options) || !options.every((option) => typeof option === "string")) return null;
  if (!isPollDuration(minutes)) return null;
  const answer = readAnswer((body as Record<string, unknown>).answer);
  if (answer === undefined) return null;
  return { question, options, minutes, answer };
}

const QUIZ_FAILURES: Record<QuizFailure | "invalid-minutes", (index?: number) => { status: number; message: string }> = {
  "invalid-count": () => ({ status: 400, message: `A quiz has ${MIN_QUIZ_QUESTIONS} to ${MAX_QUIZ_QUESTIONS} questions.` }),
  "invalid-seconds": () => ({ status: 400, message: "Choose how long each question gets." }),
  "invalid-quiz-question": (index = 0) => ({ status: 400, message: `Question ${index + 1} needs its text, ${MIN_OPTIONS} to ${MAX_OPTIONS} different options, and the right one marked.` }),
  "invalid-minutes": () => ({ status: 400, message: "Choose how long the quiz stays open." }),
  "one-open": () => CREATE_FAILURES["one-open"],
};

/** A quiz is started like a poll, but with a list of questions. Null if it's malformed. */
function readQuizInput(body: { questions: unknown; seconds?: unknown }): QuizInput | null {
  if (!Array.isArray(body.questions) || typeof body.seconds !== "number") return null;
  const questions = body.questions.map((entry: unknown) => {
    const input = readPollInput({ ...(entry as object), minutes: null });
    return input?.answer ? { question: input.question, options: input.options, answer: input.answer } : null;
  });
  return questions.every((question) => question !== null) ? { questions, seconds: body.seconds } : null;
}

// With "minutes" it's an open quiz, played whenever people like; without, everyone plays together now.
function startQuiz(body: { questions: unknown; minutes?: unknown }, author: { seatId: string; name: string }, app: App): Response {
  const input = readQuizInput(body);
  if (!input) return Response.json({ error: "Send the questions, each with its options and right answer, and the seconds for each." }, { status: 400 });
  const { minutes } = body;
  if (minutes === undefined) return quizResponse(app.startQuiz(author, input));
  return quizResponse(minutes === null || typeof minutes === "number" ? app.startOpenQuiz(author, { ...input, minutes }) : { ok: false, reason: "invalid-minutes" });
}

function quizResponse(result: QuizCreateResult | OpenQuizCreateResult): Response {
  if (!result.ok) {
    const { status, message } = QUIZ_FAILURES[result.reason](result.index);
    return Response.json({ error: message, reason: result.reason, index: result.index }, { status });
  }
  return Response.json({ poll: result.quiz }, { status: 201 });
}

export async function handleStartPoll(request: Request, author: { seatId: string; name: string }, app: App): Promise<Response> {
  const body: unknown = await request.json().catch(() => null);
  if (body && typeof body === "object" && "questions" in body) return startQuiz(body, author, app);
  const input = readPollInput(body);
  if (!input) return Response.json({ error: "Send a question, its options and how long it stays open." }, { status: 400 });
  const result = app.startPoll(author, input);
  if (!result.ok) {
    const { status, message } = CREATE_FAILURES[result.reason];
    return Response.json({ error: message, reason: result.reason }, { status });
  }
  return Response.json({ poll: result.poll }, { status: 201 });
}

export async function handleVote(request: Request, pollId: string, person: { seatId: string; name: string }, app: App): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { option?: unknown; question?: unknown } | null;
  if (app.quizzes.has(pollId) || app.openQuizzes.has(pollId)) return answerQuiz(body, pollId, person, app);
  const result = typeof body?.option === "number" ? app.polls.vote(pollId, person.seatId, body.option) : "unavailable";
  if (result !== "counted") return Response.json({ error: VOTE_FAILURES[result], reason: result }, { status: 409 });
  app.publishPolls();
  return new Response(null, { status: 204 });
}

function answerQuiz(body: { option?: unknown; question?: unknown } | null, quizId: string, person: { seatId: string; name: string }, app: App): Response {
  const { option, question } = body ?? {};
  const quizzes = app.openQuizzes.has(quizId) ? app.openQuizzes : app.quizzes;
  const result = typeof option === "number" && typeof question === "number" ? quizzes.answer(quizId, person, question, option) : "unavailable";
  if (result === "counted" && quizzes === app.openQuizzes) app.updateOpenQuiz();
  else if (result === "counted") app.updateQuiz();
  return answerResponse(result);
}

/** Shows this person the next question of an open quiz. question: which one, so a double tap can't skip one. */
export async function handleNextQuestion(request: Request, quizId: string, person: { seatId: string; name: string }, app: App): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { question?: unknown } | null;
  const result = typeof body?.question === "number" ? app.openQuizzes.showNext(quizId, person, body.question) : "unavailable";
  if (result === "unavailable") return Response.json({ error: "That question isn't available any more.", reason: result }, { status: 409 });
  if (result === "counted") app.updateOpenQuiz();
  return answerResponse(result);
}

function answerResponse(result: QuizAnswerResult): Response {
  if (result === "unavailable") return Response.json({ error: "Time's up for that question.", reason: result }, { status: 409 });
  if (result !== "counted") return Response.json({ error: VOTE_FAILURES[result], reason: result }, { status: 409 });
  return new Response(null, { status: 204 });
}

export function handleClosePoll(pollId: string, app: App): Response {
  if (!app.closePoll(pollId)) return Response.json({ error: "That has already closed." }, { status: 409 });
  return new Response(null, { status: 204 });
}
