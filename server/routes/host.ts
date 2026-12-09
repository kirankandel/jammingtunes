import { handlePostMessage, handleRemoveMessage } from "../chat-api";
import { handleCreateInvite, handleRevokeInvite, listInviteViews } from "../host-api";
import { isHostRequest } from "../network";
import { isAskKind } from "../playback-asks";
import { handleBan, handleKick, handleRename, handleUnban } from "../people-api";
import { handleAddTrack, handleHostRemoveTrack, HOST_IDENTITY } from "../queue-api";
import type { App } from "../app";
import type { RequestContext } from "./context";
import { handleReaction } from "./guest";
import { decideRequest } from "./join";

const HOST_INVITE_PATH = /^\/api\/host\/invites\/(\d{6})$/;
const HOST_PERSON_PATH = /^\/api\/host\/people\/([\w-]+)\/(rename|kick|ban)$/;
const HOST_REQUEST_PATH = /^\/api\/host\/requests\/([\w-]+)\/(approve|decline)$/;
const HOST_BAN_PATH = /^\/api\/host\/bans\/([\w-]+)$/;
const HOST_TRACK_PATH = /^\/api\/host\/queue\/([\w-]+)$/;
const HOST_ASK_PATH = /^\/api\/host\/asks\/([a-z]+)$/;
const HOST_CHAT_MESSAGE_PATH = /^\/api\/host\/chat\/([\w-]+)$/;
const HOST_TRACK_MOVE_PATH = /^\/api\/host\/queue\/([\w-]+)\/move$/;

/** Everything under /api/host/: only ever answered for the host machine itself. */
export function hostRoutes({ request, pathname, ip, app }: RequestContext): Promise<Response> | Response | null {
  if (!pathname.startsWith("/api/host/")) return null;
  if (!isHostRequest(request, ip)) return Response.json({ error: "Only the host machine can do that." }, { status: 403 });
  const { method } = request;

  if (pathname === "/api/host/new-session" && method === "POST") {
    app.startNewSession();
    return new Response(null, { status: 204 });
  }
  const askKind = HOST_ASK_PATH.exec(pathname)?.[1];
  if (askKind && method === "DELETE") {
    if (!isAskKind(askKind)) return Response.json({ error: "Unknown request." }, { status: 404 });
    if (app.asks.resolve(askKind)) app.pushAsks();
    return new Response(null, { status: 204 });
  }
  if (pathname === "/api/host/chat" && method === "POST") {
    return handlePostMessage(request, HOST_IDENTITY, app.chat, app.publishChat);
  }
  const messageId = HOST_CHAT_MESSAGE_PATH.exec(pathname)?.[1];
  if (messageId && method === "DELETE") {
    return handleRemoveMessage(messageId, app.chat, app.publishChat);
  }
  if (pathname === "/api/host/react" && method === "POST") {
    return handleReaction(app, request, HOST_IDENTITY.seatId, HOST_IDENTITY.name);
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
  if (pathname === "/api/host/background" && method === "POST") {
    return loadBackground(app, request);
  }
  if (pathname === "/api/host/background" && method === "DELETE") {
    app.background.clear();
    app.publishRoom();
    return new Response(null, { status: 204 });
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
  const moveId = HOST_TRACK_MOVE_PATH.exec(pathname)?.[1];
  if (moveId && method === "POST") {
    return moveTrack(app, request, moveId);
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

const PLAYLIST_FAILURES = {
  "invalid-link": { status: 400, error: "That doesn't look like a YouTube playlist link." },
  "not-found": { status: 404, error: "Couldn't find any songs in that playlist. Is it public?" },
  unavailable: { status: 503, error: "Couldn't reach YouTube to read the playlist. Try again in a moment." },
} as const;

async function loadBackground(app: App, request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { link?: unknown } | null;
  if (typeof body?.link !== "string" || body.link.length > 500) {
    return Response.json({ error: PLAYLIST_FAILURES["invalid-link"].error }, { status: 400 });
  }
  const outcome = await app.playlists.read(body.link);
  if (!outcome.ok) {
    const failure = PLAYLIST_FAILURES[outcome.reason];
    return Response.json({ error: failure.error }, { status: failure.status });
  }
  app.background.load(outcome.playlist.title, outcome.playlist.videos, HOST_IDENTITY);
  app.onQueueChanged();
  return Response.json({ title: outcome.playlist.title, count: outcome.playlist.videos.length });
}

async function moveTrack(app: App, request: Request, trackId: string): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { direction?: unknown } | null;
  if (body?.direction !== "up" && body?.direction !== "down") {
    return Response.json({ error: "Say whether to move it up or down." }, { status: 400 });
  }
  if (!app.queue.move(trackId, body.direction)) {
    return Response.json({ error: "That song can't move that way." }, { status: 409 });
  }
  app.publishRoom();
  return new Response(null, { status: 204 });
}
