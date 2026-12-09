import type { App } from "../app";
import { handlePostMessage } from "../chat-api";
import { handleMe } from "../http";
import { buildInvite, inviteBaseUrl } from "../invite";
import { isHostRequest, joinUrls } from "../network";
import { handleAddTrack, handleRemoveTrack } from "../queue-api";
import { isReaction } from "../reactions";
import { MAX_QUERY_LENGTH } from "../search";
import type { RequestContext } from "./context";

const TRACK_PATH = /^\/api\/queue\/([\w-]+)$/;
const JOIN_FIRST = () => Response.json({ error: "Join the session first." }, { status: 401 });

/** What a seated guest can do: who am I, the shared QR, search, and their own songs. */
export async function guestRoutes({ request, pathname, ip, seatToken, session, app }: RequestContext): Promise<Response | null> {
  if (pathname === "/api/me" && request.method === "GET") {
    if (session && app.sessions.touch(session)) app.saver.schedule();
    return handleMe(session, seatToken);
  }

  // The shared session QR. Guests only get it while the host allows sharing; the host
  // always can, so the deck can preview it before switching sharing back on.
  if (pathname === "/api/invite" && request.method === "GET") {
    const isHost = isHostRequest(request, ip);
    if (!session && !isHost) return JOIN_FIRST();
    if (!isHost && !app.settings.sharedQr) {
      return Response.json({ error: "The host has turned off sharing." }, { status: 403 });
    }
    const baseUrl = inviteBaseUrl(request.headers.get("host"), joinUrls(app.port), app.port);
    return Response.json(buildInvite(baseUrl, app.sessions.accessCode));
  }

  if (pathname === "/api/search" && request.method === "GET") {
    const isHost = isHostRequest(request, ip);
    if (!session && !isHost) return JOIN_FIRST();
    return search(app, new URL(request.url).searchParams.get("q") ?? "", session && !isHost ? session.seatId : "host");
  }

  if (pathname === "/api/react" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handleReaction(app, request, session.seatId, session.name);
  }

  if (pathname === "/api/chat" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handlePostMessage(request, { seatId: session.seatId, name: session.name }, app.chat, app.publishChat);
  }

  if (pathname === "/api/skip-vote" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return voteToSkip(app, session.seatId);
  }

  if (!pathname.startsWith("/api/queue")) return null;
  if (!session) return JOIN_FIRST();

  if (pathname === "/api/queue" && request.method === "POST") {
    const addedBy = { seatId: session.seatId, name: session.name };
    return handleAddTrack(request, addedBy, app.queue, app.playback.current?.track ?? null, app.onQueueChanged);
  }
  const trackId = TRACK_PATH.exec(pathname)?.[1];
  if (trackId && request.method === "DELETE") {
    return handleRemoveTrack(trackId, session.seatId, app.queue, app.onQueueChanged);
  }
  return null;
}

async function search(app: App, query: string, who: string): Promise<Response> {
  if (query.length > MAX_QUERY_LENGTH * 2) return Response.json({ error: "That search is too long." }, { status: 400 });
  if (!app.searchLimiter.allow(who)) {
    return Response.json({ error: "That's a lot of searching. Give it a minute." }, { status: 429 });
  }
  const outcome = await app.songSearch.search(query);
  if (!outcome.ok) {
    return Response.json({ error: "Search isn't working right now. Paste a YouTube link instead." }, { status: 503 });
  }
  return Response.json({ results: outcome.results });
}

// Shared with the host deck, which reacts as the host seat.
export async function handleReaction(app: App, request: Request, seatId: string, name: string): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { reaction?: unknown } | null;
  if (!isReaction(body?.reaction)) return Response.json({ error: "Unknown reaction." }, { status: 400 });
  const current = app.playback.current;
  if (!current) return Response.json({ error: "Nothing is playing." }, { status: 409 });
  // Too fast is not an error worth showing; the tap is simply dropped.
  if (!app.reactionLimiter.allow(seatId)) return new Response(null, { status: 429 });
  // Repeating the reaction you already gave changes nothing, so nothing floats.
  if (!app.reactions.set(current.track.videoId, body.reaction, seatId)) return new Response(null, { status: 204 });
  app.sockets.sendToPlayer({ type: "reaction", reaction: body.reaction, name });
  app.publishRoom();
  return new Response(null, { status: 204 });
}

function voteToSkip(app: App, seatId: string): Response {
  const current = app.playback.current;
  if (!current) return Response.json({ error: "Nothing is playing." }, { status: 409 });
  if (current.track.addedBy.seatId === seatId) {
    return Response.json({ error: "You can't vote to skip your own song." }, { status: 409 });
  }
  app.skipVotes.vote(current.track.id, seatId);
  const { count, needed } = app.skipVotes.view(current.track.id, app.sockets.onlineSeatIds());
  if (count >= needed) {
    app.playback.finish(current.track.id);
    app.onQueueChanged();
  } else {
    app.publishRoom();
  }
  return new Response(null, { status: 204 });
}
