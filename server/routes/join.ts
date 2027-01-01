import type { App } from "../app";
import { DEVICE_COOKIE, deviceCookie, handleJoin, joinFailureMessage, jsonWithCookies, readCookie, seatCookie } from "../http";
import { isHostOnly } from "../host-access";
import type { Session } from "../sessions";
import type { RequestContext } from "./context";

const JOINING_PATHS = new Set(["/api/join", "/api/rejoin"]);
const JOIN_REQUEST_PATH = /^\/api\/join\/requests\/([\w-]+)$/;

/** Joining: with a code or invite, and the waiting room for shared-code joiners. */
export async function joinRoutes({ request, pathname, ip, app }: RequestContext): Promise<Response | null> {
  if (JOINING_PATHS.has(pathname) && request.method === "POST" && isHostOnly(app, ip)) {
    return Response.json({ error: "This computer is the host. Use the host deck.", reason: "host-machine" }, { status: 403 });
  }
  if (pathname === "/api/join" && request.method === "POST") {
    const response = await handleJoin(request, ip, app.sessions, {
      sharedCode: app.sharedCodePolicy(),
      onTakeover: (replaced) => app.sockets.kickGuest(replaced.tokenHash),
      requestApproval: (name, requestIp) => requestApproval(app, name, requestIp),
      rememberDevice: (session) => rememberDevice(app, request, session),
    });
    if (response.ok) app.onSessionsChanged();
    return response;
  }

  const id = JOIN_REQUEST_PATH.exec(pathname)?.[1];
  if (id && request.method === "GET") {
    const outcome = app.joinRequests.check(id, ip);
    if (!outcome) return Response.json({ status: "gone" }, { status: 404 });
    if (outcome.status !== "approved") return Response.json(outcome);
    const cookies = [seatCookie(outcome.token)];
    const seated = app.sessions.findByToken(outcome.token);
    if (seated) cookies.push(rememberDevice(app, request, seated));
    return jsonWithCookies({ status: "approved", name: outcome.name }, cookies);
  }
  if (pathname === "/api/rejoin" && request.method === "POST") return rejoinRemembered(app, request, ip);
  if (id && request.method === "DELETE") {
    if (app.joinRequests.cancel(id, ip)) app.pushPeople();
    return new Response(null, { status: 204 });
  }

  return null;
}

// The browser's existing key is reused, so one device keeps one remembered entry.
function rememberDevice(app: App, request: Request, session: Session): string {
  const existingKey = readCookie(request, DEVICE_COOKIE);
  app.onSeatedAgain(session, app.rememberedDevices.find(existingKey)?.tokenHash);
  const key = app.rememberedDevices.remember(session.seatId, session.name, existingKey, session.tokenHash);
  app.saver.schedule();
  return deviceCookie(key);
}

// A device that joined before comes straight back in as the same person: no code, no approval.
function rejoinRemembered(app: App, request: Request, ip: string): Response {
  const device = app.rememberedDevices.find(readCookie(request, DEVICE_COOKIE));
  if (!device) return Response.json({ error: "This device isn't remembered." }, { status: 404 });
  const result = app.sessions.rejoin(device.seatId, device.name, ip, app.sharedCodePolicy());
  if (!result.ok) {
    const message = result.reason === "needs-approval" ? "Ask the host to let you in." : joinFailureMessage(result.reason);
    return Response.json({ error: message, reason: result.reason }, { status: 409 });
  }
  for (const replaced of result.replaced) app.sockets.kickGuest(replaced.tokenHash);
  app.onSessionsChanged();
  return jsonWithCookies({ name: result.session.name }, [seatCookie(result.token), rememberDevice(app, request, result.session)]);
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
