import type { App } from "./app";
import { exampleOf } from "./banter";
import { LINES } from "./banter-lines";

const DECISIONS = ["retire", "keep", "bring-back"] as const;
export type BanterDecision = (typeof DECISIONS)[number];
const ALL_LINES = new Set(Object.values(LINES).flat());

const GONE = () => Response.json({ error: "That line is already gone." }, { status: 404 });

/** A guest's "Didn't get it" on a banter line in chat: it goes to the host. */
export function handleReportBanter(messageId: string, seatId: string, app: App): Response {
  return app.reportBanter(messageId, seatId) ? new Response(null, { status: 204 }) : GONE();
}

/** The host's own, which needs nobody else's say. */
export function handleRetireBanter(messageId: string, app: App): Response {
  return app.retireBanterMessage(messageId) ? new Response(null, { status: 204 }) : GONE();
}

export function handleBanterReview(app: App): Response {
  return Response.json({
    reported: app.banter.reported.map(({ line, seatIds }) => ({ line, example: exampleOf(line), people: seatIds.length })),
    retired: app.banter.retired.map((line) => ({ line, example: exampleOf(line) })),
  });
}

export async function handleDecideOnBanter(request: Request, app: App): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { line?: unknown; decision?: unknown } | null;
  const decision = DECISIONS.find((known) => known === body?.decision);
  if (!decision || typeof body?.line !== "string" || !ALL_LINES.has(body.line)) return Response.json({ error: "Choose a line, and whether to retire it, keep it or bring it back." }, { status: 400 });
  return app.decideOnBanter(body.line, decision) ? new Response(null, { status: 204 }) : GONE();
}
