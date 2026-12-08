import type { App } from "../app";
import { handleJoin, joinFailureMessage, seatCookie } from "../http";
import type { RequestContext } from "./context";

const JOIN_REQUEST_PATH = /^\/api\/join\/requests\/([\w-]+)$/;

/** Joining: with a code or invite, and the waiting room for shared-code joiners. */
export async function joinRoutes({ request, pathname, ip, app }: RequestContext): Promise<Response | null> {
  if (pathname === "/api/join" && request.method === "POST") {
    const response = await handleJoin(request, ip, app.sessions, {
      sharedCode: app.sharedCodePolicy(),
      onTakeover: (replaced) => app.sockets.kickGuest(replaced.tokenHash),
      requestApproval: (name, requestIp) => requestApproval(app, name, requestIp),
    });
    if (response.ok) app.onSessionsChanged();
    return response;
  }

  const id = JOIN_REQUEST_PATH.exec(pathname)?.[1];
  if (id && request.method === "GET") {
    const outcome = app.joinRequests.check(id, ip);
    if (!outcome) return Response.json({ status: "gone" }, { status: 404 });
    if (outcome.status !== "approved") return Response.json(outcome);
    return Response.json({ status: "approved", name: outcome.name }, { headers: { "Set-Cookie": seatCookie(outcome.token) } });
  }
  if (id && request.method === "DELETE") {
    if (app.joinRequests.cancel(id, ip)) app.pushPeople();
    return new Response(null, { status: 204 });
  }

  return null;
}

function requestApproval(app: App, name: string, ip: string): Response {
  const created = app.joinRequests.create(name, ip);
  if (!created.ok) {
    const message =
      created.reason === "too-many-requests"
        ? "You've asked several times already. Wait a few minutes, or ask the host for a personal invite."
        : "Too many people are waiting. Try again in a minute.";
    return Response.json({ error: message, reason: created.reason }, { status: 429 });
  }
  app.pushPeople();
  return Response.json({ pending: true, requestId: created.request.id, name: created.request.name }, { status: 202 });
}

/** The host's answer to someone waiting to join. */
export function decideRequest(app: App, id: string, decision: "approve" | "decline"): Response {
  const request = app.joinRequests.take(id);
  if (!request) return Response.json({ error: "That request has expired or was withdrawn." }, { status: 404 });

  if (decision === "decline") {
    app.joinRequests.answer(request, { status: "declined" });
    app.pushPeople();
    return new Response(null, { status: 204 });
  }

  const result = app.sessions.admit(request.name, request.ip);
  if (!result.ok) {
    const message = result.reason === "needs-approval" ? "Couldn't seat them." : joinFailureMessage(result.reason);
    app.joinRequests.answer(request, { status: "failed", message });
    app.pushPeople();
    return Response.json({ error: message }, { status: 409 });
  }
  for (const replaced of result.replaced) app.sockets.kickGuest(replaced.tokenHash);
  app.joinRequests.answer(request, { status: "approved", token: result.token, name: result.session.name });
  app.onSessionsChanged();
  return new Response(null, { status: 204 });
}

// With sharing switched off, nobody can come in through the shared code, so the waiting are told.
export function turnAwayWaiting(app: App): void {
  for (const waiting of app.joinRequests.list()) {
    const request = app.joinRequests.take(waiting.id);
    if (request) app.joinRequests.answer(request, { status: "failed", message: joinFailureMessage("invite-only") });
  }
  app.pushPeople();
}
