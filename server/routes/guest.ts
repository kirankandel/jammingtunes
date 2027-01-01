import type { App } from "../app";
import { handleReportBanter } from "../banter-api";
import { handlePostMessage } from "../chat-api";
import { handleNextQuestion, handleStartPoll, handleVote } from "../poll-api";
import { handleMe } from "../http";
import { isAskKind, type AskKind } from "../playback-asks";
import { buildInvite, inviteBaseUrl } from "../invite";
import { actsAsHost } from "../host-access";
import { joinUrls } from "../network";
import { handleAddPlaylist, handlePreviewPlaylist } from "../playlist-api";
import { BAD_MOVE_MESSAGE, handleAddTrack, handleMoveSaved, handleRemoveSaved, handleRemoveTrack, readMoveTarget, swapResponse } from "../queue-api";
import { isVoteOrder } from "../queue";
import { isReaction } from "../reactions";
import { MAX_QUERY_LENGTH } from "../search";
import type { RequestContext } from "./context";

const TRACK_PATH = /^\/api\/queue\/([\w-]+)$/;
const TRACK_MOVE_PATH = /^\/api\/queue\/([\w-]+)\/move$/;
const TRACK_VOTE_PATH = /^\/api\/queue\/([\w-]+)\/vote$/;
const SAVED_PATH = /^\/api\/saved\/([\w-]+)$/;
const SAVED_MOVE_PATH = /^\/api\/saved\/([\w-]+)\/move$/;
const SAVED_TO_QUEUE_PATH = /^\/api\/saved\/([\w-]+)\/to-queue$/;
const TRACK_TO_SAVED_PATH = /^\/api\/queue\/([\w-]+)\/to-saved$/;
const POLL_VOTE_PATH = /^\/api\/poll\/([\w-]+)\/vote$/;
const POLL_NEXT_PATH = /^\/api\/poll\/([\w-]+)\/next$/;
const BANTER_REPORT_PATH = /^\/api\/banter\/([\w-]+)\/report$/;
const JOIN_FIRST = () => Response.json({ error: "Join the session first." }, { status: 401 });

// What counts as taking part, when banter compares someone's day with their last one.
const TAKES_PART = new Set(["/api/react", "/api/chat", "/api/queue", "/api/queue/playlist", "/api/skip-vote"]);

/** What a seated guest can do: who am I, the shared QR, search, and their own songs. */
export async function guestRoutes(context: RequestContext): Promise<Response | null> {
  const { request, pathname, session, app } = context;
  const response = await answer(context);
  if (session && response?.ok && request.method === "POST" && TAKES_PART.has(pathname)) {
    app.activity.did(session.name);
    app.saver.schedule();
  }
  return response;
}

async function answer(context: RequestContext): Promise<Response | null> {
  const { request, pathname, seatToken, session, app } = context;
  if (pathname === "/api/me" && request.method === "GET") {
    if (session && app.sessions.touch(session)) app.saver.schedule();
    return handleMe(session, seatToken);
  }

  // The deck asks before opening: on another device, whether it may; on the host machine, whether one already is.
  if (pathname === "/api/hosting" && request.method === "GET") {
    const isHost = actsAsHost(context);
    return Response.json({ isHost, isSeated: session !== null, deckOpen: isHost && app.sockets.hasPlayer });
  }

  // The shared session QR. Guests only get it while the host allows sharing; the host
  // always can, so the deck can preview it before switching sharing back on.
  if (pathname === "/api/invite" && request.method === "GET") {
    const isHost = actsAsHost(context);
    if (!session && !isHost) return JOIN_FIRST();
    if (!isHost && !app.settings.sharedQr) {
      return Response.json({ error: "The host has turned off sharing." }, { status: 403 });
    }
    const baseUrl = inviteBaseUrl(request.headers.get("host"), joinUrls(app.port), app.port);
    return Response.json(buildInvite(baseUrl, app.sessions.accessCode));
  }

  if (pathname === "/api/search" && request.method === "GET") {
    const isHost = actsAsHost(context);
    if (!session && !isHost) return JOIN_FIRST();
    return search(app, new URL(request.url).searchParams.get("q") ?? "", session?.seatId ?? "host");
  }

  if (pathname === "/api/playlist" && request.method === "GET") {
    if (!session) return JOIN_FIRST();
    return handlePreviewPlaylist(request, { seatId: session.seatId, name: session.name }, app);
  }

  if (pathname === "/api/react" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handleReaction(app, request, session.seatId, session.name);
  }

  if (pathname === "/api/chat" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handlePostMessage(request, { seatId: session.seatId, name: session.name }, app.chat, app.onChatted);
  }

  const banterId = BANTER_REPORT_PATH.exec(pathname)?.[1];
  if (banterId && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handleReportBanter(banterId, session.seatId, app);
  }

  if (pathname === "/api/ask" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return askHost(app, request, { seatId: session.seatId, name: session.name });
  }

  if (pathname === "/api/poll" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    if (!app.settings.guestPolls && !app.cohosts.isActive(session.seatId, app.onlineGuestCount())) {
      return Response.json({ error: "Only the host and co-hosts can start polls and questions right now." }, { status: 403 });
    }
    return handleStartPoll(request, { seatId: session.seatId, name: session.name }, app);
  }
  const pollVoteId = POLL_VOTE_PATH.exec(pathname)?.[1];
  if (pollVoteId && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handleVote(request, pollVoteId, { seatId: session.seatId, name: session.name }, app);
  }

  const pollNextId = POLL_NEXT_PATH.exec(pathname)?.[1];
  if (pollNextId && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return handleNextQuestion(request, pollNextId, { seatId: session.seatId, name: session.name }, app);
  }

  if (pathname === "/api/skip-vote" && request.method === "POST") {
    if (!session) return JOIN_FIRST();
    return voteToSkip(app, { seatId: session.seatId, name: session.name });
  }

  if (pathname.startsWith("/api/saved/")) {
    if (!session) return JOIN_FIRST();
    const savedId = SAVED_PATH.exec(pathname)?.[1];
    if (savedId && request.method === "DELETE") return handleRemoveSaved(savedId, session.seatId, app.saved, app.publishRoom);
    const savedMoveId = SAVED_MOVE_PATH.exec(pathname)?.[1];
    if (savedMoveId && request.method === "POST") return handleMoveSaved(request, savedMoveId, session.seatId, app.saved, app.publishRoom);
    const toQueueId = SAVED_TO_QUEUE_PATH.exec(pathname)?.[1];
    if (toQueueId && request.method === "POST") return swapResponse(app.swapSavedIntoQueue(toQueueId, session.seatId));
    return null;
  }

  if (!pathname.startsWith("/api/queue")) return null;
  if (!session) return JOIN_FIRST();

  if (pathname === "/api/queue" && request.method === "POST") {
    const addedBy = { seatId: session.seatId, name: session.name };
    return handleAddTrack(request, addedBy, app.queue, app.saved, app.playback.current?.track ?? null, app.onQueueChanged);
  }
  if (pathname === "/api/queue/playlist" && request.method === "POST") {
    const stillSeated = () => app.sessions.isSeated(session.tokenHash);
    return handleAddPlaylist(request, { seatId: session.seatId, name: session.name }, app, stillSeated);
  }
  const trackId = TRACK_PATH.exec(pathname)?.[1];
  if (trackId && request.method === "DELETE") {
    return handleRemoveTrack(trackId, session.seatId, app.queue, app.onQueueChanged);
  }
  const toSavedId = TRACK_TO_SAVED_PATH.exec(pathname)?.[1];
  if (toSavedId && request.method === "POST") return swapResponse(app.swapQueuedIntoSaved(toSavedId, session.seatId));
  const moveId = TRACK_MOVE_PATH.exec(pathname)?.[1];
  if (moveId && request.method === "POST") {
    return moveOwnTrack(app, request, moveId, session.seatId);
  }
  const voteId = TRACK_VOTE_PATH.exec(pathname)?.[1];
  if (voteId && request.method === "POST") {
    if (!app.queue.vote(voteId, session.seatId, app.playingSeatId())) {
      return Response.json({ error: "You can vote on other people's songs while the host has voting on." }, { status: 409 });
    }
    app.publishRoom();
    const voted = app.queue.tracks.find((track) => track.id === voteId)?.votes?.includes(session.seatId) ?? false;
    // A vote the turns hold back looks like it did nothing; the phone says why.
    return Response.json({ heldByTurns: voted && app.queue.heldByTurns(voteId, app.playingSeatId()) });
  }
  return null;
}

async function moveOwnTrack(app: App, request: Request, trackId: string, seatId: string): Promise<Response> {
  const target = await readMoveTarget(request);
  if (!target) return Response.json({ error: BAD_MOVE_MESSAGE }, { status: 400 });
  const moved = "index" in target ? app.queue.moveOwnTo(trackId, seatId, target.index) : app.queue.moveOwn(trackId, seatId, target.direction);
  if (!moved) {
    const reason = isVoteOrder(app.queue.order) ? "While voting is on, the room's votes set the order." : "You can only swap between your own songs.";
    return Response.json({ error: reason }, { status: 409 });
  }
  app.publishRoom();
  return new Response(null, { status: 204 });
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
  app.postBanter(app.banter.reacted({ seatId, name }, body.reaction, current.track));
  app.publishRoom();
  return new Response(null, { status: 204 });
}

function voteToSkip(app: App, person: { seatId: string; name: string }): Response {
  const current = app.playback.current;
  if (!current) return Response.json({ error: "Nothing is playing." }, { status: 409 });
  app.skipVotes.vote(current.track.id, person.seatId);
  const { count, needed } = app.skipVotes.view(current.track.id, app.sockets.onlineSeatIds());
  if (count >= needed) {
    app.playback.finish(current.track.id, "vote");
    app.onQueueChanged();
  } else {
    app.publishRoom();
  }
  // After the song ends, so a vote that removes it gets the line about that and not one of its own.
  app.postBanter(app.banter.votedToSkip(person, current.track));
  return new Response(null, { status: 204 });
}

const ASK_SENT: Record<AskKind, string> = {
  pause: "Asked the host to pause.",
  resume: "Asked the host to resume.",
  louder: "Asked the host to turn it up.",
  quieter: "Asked the host to turn it down.",
};

// Asking only makes sense for the current state: pausing something playing, resuming something paused.
async function askHost(app: App, request: Request, person: { seatId: string; name: string }): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { kind?: unknown } | null;
  if (!isAskKind(body?.kind)) return Response.json({ error: "Unknown request." }, { status: 400 });
  const status = app.playback.current?.status;
  if (!status) return Response.json({ error: "Nothing is playing." }, { status: 409 });
  if (body.kind === "pause" && status !== "playing") return Response.json({ error: "It's not playing right now." }, { status: 409 });
  if (body.kind === "resume" && status !== "paused") return Response.json({ error: "It's not paused." }, { status: 409 });
  const asked = app.asks.ask(body.kind, person);
  if (!asked.ok) {
    const seconds = Math.max(1, Math.ceil((asked.retryAt - Date.now()) / 1000));
    return Response.json({ error: `You just asked. Try again in ${seconds} seconds.` }, { status: 429 });
  }
  app.pushAsks();
  if (body.kind === "louder" || body.kind === "quieter") app.postBanter(app.banter.askedForVolume(person, body.kind));
  return Response.json({ message: ASK_SENT[body.kind] }, { status: 201 });
}
