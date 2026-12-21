import type { App } from "./app";
import { isPollDuration, MAX_OPTIONS, MAX_OPTION_LENGTH, MAX_QUESTION_LENGTH, MIN_OPTIONS, type CreateFailure, type PollInput } from "./polls";

const CREATE_FAILURES: Record<CreateFailure, { status: number; message: string }> = {
  "invalid-question": { status: 400, message: `Ask a question of up to ${MAX_QUESTION_LENGTH} characters.` },
  "invalid-options": {
    status: 400,
    message: `Give ${MIN_OPTIONS} to ${MAX_OPTIONS} different options, each up to ${MAX_OPTION_LENGTH} characters.`,
  },
  "invalid-duration": { status: 400, message: "Choose how long the poll stays open." },
  "one-open": { status: 409, message: "There's already a poll open. Close it first." },
};

function readPollInput(body: unknown): PollInput | null {
  if (!body || typeof body !== "object") return null;
  const { question, options, minutes } = body as Record<string, unknown>;
  if (typeof question !== "string" || !Array.isArray(options) || !options.every((option) => typeof option === "string")) return null;
  if (!isPollDuration(minutes)) return null;
  return { question, options, minutes };
}

export async function handleStartPoll(request: Request, author: { seatId: string; name: string }, app: App): Promise<Response> {
  const input = readPollInput(await request.json().catch(() => null));
  if (!input) return Response.json({ error: "Send a question, its options and how long it stays open." }, { status: 400 });
  const result = app.startPoll(author, input);
  if (!result.ok) {
    const { status, message } = CREATE_FAILURES[result.reason];
    return Response.json({ error: message, reason: result.reason }, { status });
  }
  return Response.json({ poll: result.poll }, { status: 201 });
}

export async function handleVote(request: Request, pollId: string, seatId: string, app: App): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { option?: unknown } | null;
  if (typeof body?.option !== "number" || !app.polls.vote(pollId, seatId, body.option)) {
    return Response.json({ error: "That poll has closed." }, { status: 409 });
  }
  app.publishPolls();
  return new Response(null, { status: 204 });
}

export function handleClosePoll(pollId: string, app: App): Response {
  if (!app.closePoll(pollId)) return Response.json({ error: "That poll has already closed." }, { status: 409 });
  return new Response(null, { status: 204 });
}
