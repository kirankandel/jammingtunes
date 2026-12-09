import type { ChatLog, PostResult } from "./chat";
import { MAX_MESSAGE_LENGTH } from "./chat";

type PostFailure = Extract<PostResult, { ok: false }>["reason"];

const FAILURES: Record<PostFailure, { status: number; message: string }> = {
  empty: { status: 400, message: "Write something first." },
  "too-long": { status: 400, message: `Keep it under ${MAX_MESSAGE_LENGTH} characters.` },
  "too-fast": { status: 429, message: "Slow down a little." },
};

export async function handlePostMessage(
  request: Request,
  author: { seatId: string; name: string },
  chat: ChatLog,
  onChange: () => void,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  if (typeof body?.text !== "string") return Response.json({ error: FAILURES.empty.message }, { status: 400 });
  const posted = chat.post(author, body.text);
  if (!posted.ok) {
    const failure = FAILURES[posted.reason];
    return Response.json({ error: failure.message, reason: posted.reason }, { status: failure.status });
  }
  onChange();
  return Response.json({ message: posted.message }, { status: 201 });
}

export function handleRemoveMessage(id: string, chat: ChatLog, onChange: () => void): Response {
  if (!chat.remove(id)) return Response.json({ error: "That message is already gone." }, { status: 404 });
  onChange();
  return new Response(null, { status: 204 });
}
