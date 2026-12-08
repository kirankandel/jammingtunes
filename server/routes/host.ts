import { handleCreateInvite, handleRevokeInvite, listInviteViews } from "../host-api";
import { isHostRequest } from "../network";
import { handleBan, handleKick, handleRename, handleUnban } from "../people-api";
import { handleAddTrack, handleHostRemoveTrack, HOST_IDENTITY } from "../queue-api";
import type { RequestContext } from "./context";
import { decideRequest } from "./join";

const HOST_INVITE_PATH = /^\/api\/host\/invites\/(\d{6})$/;
const HOST_PERSON_PATH = /^\/api\/host\/people\/([\w-]+)\/(rename|kick|ban)$/;
const HOST_REQUEST_PATH = /^\/api\/host\/requests\/([\w-]+)\/(approve|decline)$/;
const HOST_BAN_PATH = /^\/api\/host\/bans\/([\w-]+)$/;
const HOST_TRACK_PATH = /^\/api\/host\/queue\/([\w-]+)$/;

/** Everything under /api/host/: only ever answered for the host machine itself. */
export function hostRoutes({ request, pathname, ip, app }: RequestContext): Promise<Response> | Response | null {
  if (!pathname.startsWith("/api/host/")) return null;
  if (!isHostRequest(request, ip)) return Response.json({ error: "Only the host machine can do that." }, { status: 403 });
  const { method } = request;

  if (pathname === "/api/host/new-session" && method === "POST") {
    app.startNewSession();
    return new Response(null, { status: 204 });
  }
  if (pathname === "/api/host/queue" && method === "POST") {
    return handleAddTrack(request, HOST_IDENTITY, app.queue, app.playback.current?.track ?? null, app.onQueueChanged);
  }
  if (pathname === "/api/host/invites" && method === "GET") {
    return Response.json({ invites: listInviteViews(app.sessions, app.hostInviteBaseUrl()) });
  }
  if (pathname === "/api/host/invites" && method === "POST") {
    return handleCreateInvite(request, app.sessions, app.hostInviteBaseUrl(), app.onSessionsChanged);
  }
  if (pathname === "/api/host/people" && method === "GET") {
    return Response.json(app.peopleView());
  }

  const person = HOST_PERSON_PATH.exec(pathname);
  if (person?.[1] && person[2] && method === "POST") {
    const [, seatId, action] = person;
    if (action === "rename") return handleRename(request, seatId, app.sessions, app.onPersonRenamed);
    if (action === "ban") return handleBan(request, seatId, app.sessions, app.onPersonRemoved);
    return handleKick(seatId, app.sessions, app.onPersonRemoved);
  }
  const joinRequest = HOST_REQUEST_PATH.exec(pathname);
  if (joinRequest?.[1] && method === "POST") {
    return decideRequest(app, joinRequest[1], joinRequest[2] === "approve" ? "approve" : "decline");
  }
  const banId = HOST_BAN_PATH.exec(pathname)?.[1];
  if (banId && method === "DELETE") {
    return handleUnban(banId, app.sessions, app.onSessionsChanged);
  }
  const trackId = HOST_TRACK_PATH.exec(pathname)?.[1];
  if (trackId && method === "DELETE") {
    return handleHostRemoveTrack(trackId, app.queue, app.onQueueChanged);
  }
  const inviteCode = HOST_INVITE_PATH.exec(pathname)?.[1];
  if (inviteCode && method === "DELETE") {
    return handleRevokeInvite(
      inviteCode,
      app.sessions,
      (unseated) => app.sockets.kickGuest(unseated.tokenHash, "revoked"),
      app.onSessionsChanged,
    );
  }
  return Response.json({ error: "Unknown host action." }, { status: 404 });
}
