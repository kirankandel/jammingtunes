import { handleBanterReview, handleDecideOnBanter, handleRetireBanter } from "../banter-api";
import { handlePostMessage, handleRemoveMessage } from "../chat-api";
import { handleClosePoll, handleNextQuestion, handleStartPoll, handleVote } from "../poll-api";
import { handleCreateInvite, handleRevokeInvite, listInviteViews } from "../host-api";
import { actsAsHost, cohostRefusal } from "../host-access";
import { withoutDeviceDetails } from "../people-api";
import { MAX_SONG_MINUTES_LIMIT } from "../persistence";
import { isAskKind } from "../playback-asks";
import { handleAddPlaylist, handlePreviewPlaylist } from "../playlist-api";
import { handleBan, handleKick, handleRename, handleUnban } from "../people-api";
import { BAD_MOVE_MESSAGE, handleAddTrack, handleHostRemoveTrack, handleMoveSaved, handleRemoveSaved, HOST_IDENTITY, readMoveTarget, swapResponse } from "../queue-api";
import type { App } from "../app";
import type { Session } from "../sessions";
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
const HOST_BANTER_RETIRE_PATH = /^\/api\/host\/banter\/([\w-]+)\/retire$/;
const HOST_COHOST_PATH = /^\/api\/host\/cohosts\/([\w-]+)$/;
const HOST_HOSTS_PATH = /^\/api\/host\/hosts\/([\w-]+)$/;
const CONTROL_ACTIONS = new Set(["pause", "resume", "skip", "volume"]);
const HOST_TRACK_MOVE_PATH = /^\/api\/host\/queue\/([\w-]+)\/move$/;
const HOST_TRACK_UNPIN_PATH = /^\/api\/host\/queue\/([\w-]+)\/unpin$/;
// The host's own saved list; co-hosts have their own, through the guest routes.
const HOST_POLL_VOTE_PATH = /^\/api\/host\/poll\/([\w-]+)\/vote$/;
const HOST_POLL_NEXT_PATH = /^\/api\/host\/poll\/([\w-]+)\/next$/;
const HOST_POLL_CLOSE_PATH = /^\/api\/host\/poll\/([\w-]+)\/close$/;
const HOST_SAVED_PATH = /^\/api\/host\/saved\/([\w-]+)$/;
const HOST_SAVED_MOVE_PATH = /^\/api\/host\/saved\/([\w-]+)\/move$/;
// Guests' saved songs, which only the host (not co-hosts) can look over and remove.
const EVERYONE_SAVED_PATH = /^\/api\/host\/everyone-saved\/([\w-]+)$/;
const EVERYONE_SAVED_MOVE_PATH = /^\/api\/host\/everyone-saved\/([\w-]+)\/move$/;
// Switching songs between Up next and a saved list: the host's own, or any guest's.
const HOST_SAVED_TO_QUEUE_PATH = /^\/api\/host\/saved\/([\w-]+)\/to-queue$/;
const EVERYONE_SAVED_TO_QUEUE_PATH = /^\/api\/host\/everyone-saved\/([\w-]+)\/to-queue$/;
const HOST_TRACK_TO_SAVED_PATH = /^\/api\/host\/queue\/([\w-]+)\/to-saved$/;

/** Everything under /api/host/: answered for the host, and for active co-hosts within limits. */
export function hostRoutes(context: RequestContext): Promise<Response> | Response | null {
  const { request, pathname, session, app } = context;
  if (!pathname.startsWith("/api/host/")) return null;
  const { method } = request;
  const isHost = actsAsHost(context);
  if (!isHost) {
    const online = app.onlineGuestCount();
    if (!session || !app.cohosts.isActive(session.seatId, online)) {
      return Response.json({ error: "Only the host or a co-host can do that." }, { status: 403 });
    }
    const refusal = cohostRefusal(method, pathname, (seatId) => app.hosts.has(seatId) || app.cohosts.view(online).some((c) => c.seatId === seatId));
    if (refusal) return Response.json({ error: refusal }, { status: 403 });
  }

  const savedId = HOST_SAVED_PATH.exec(pathname)?.[1];
  const savedMoveId = HOST_SAVED_MOVE_PATH.exec(pathname)?.[1];
  if ((savedId || savedMoveId) && !isHost) {
    return Response.json({ error: "Only the host can change the host's saved songs." }, { status: 403 });
  }
  if (savedId && method === "DELETE") return handleRemoveSaved(savedId, HOST_IDENTITY.seatId, app.saved, app.publishRoom);
  if (savedMoveId && method === "POST") return handleMoveSaved(request, savedMoveId, HOST_IDENTITY.seatId, app.saved, app.publishRoom);

  const guestSavedMoveId = EVERYONE_SAVED_MOVE_PATH.exec(pathname)?.[1];
  if (guestSavedMoveId && method === "POST") {
    if (!isHost) return Response.json({ error: "Only the host can reorder guests' saved songs." }, { status: 403 });
    const owner = app.saved.find(guestSavedMoveId)?.addedBy.seatId;
    if (!owner || owner === HOST_IDENTITY.seatId) return Response.json({ error: "That song is no longer saved." }, { status: 404 });
    return handleMoveSaved(request, guestSavedMoveId, owner, app.saved, app.publishRoom);
  }

  const swap = swapAsHost(app, method, pathname, isHost);
  if (swap) return swap;

  const guestSavedId = EVERYONE_SAVED_PATH.exec(pathname)?.[1];
  if (guestSavedId && method === "DELETE") {
    if (!isHost) return Response.json({ error: "Only the host can remove guests' saved songs." }, { status: 403 });
    if (!app.removeGuestSaved(guestSavedId)) return Response.json({ error: "That song is no longer saved." }, { status: 404 });
    return new Response(null, { status: 204 });
  }

  const cohostSeat = HOST_COHOST_PATH.exec(pathname)?.[1];
  if (cohostSeat && method === "POST") return appointCohost(app, cohostSeat);
  if (cohostSeat && method === "DELETE") {
    if (app.cohosts.remove(cohostSeat)) app.publishRoom();
    return new Response(null, { status: 204 });
  }
  if (pathname === "/api/host/control" && method === "POST") return control(app, request, isHost ? "host" : "co-host", session);
  if (pathname === "/api/host/song-limit" && method === "POST") return setSongLimit(app, request);

  const hostSeat = HOST_HOSTS_PATH.exec(pathname)?.[1];
  if (hostSeat && method === "POST") {
    if (!app.makeHost(hostSeat)) return Response.json({ error: "That person has left." }, { status: 404 });
    return new Response(null, { status: 204 });
  }
  if (hostSeat && method === "DELETE") {
    app.removeHost(hostSeat);
    return new Response(null, { status: 204 });
  }

  if (pathname === "/api/host/new-session" && method === "POST") {
    app.startNewSession(session?.seatId);
    return new Response(null, { status: 204 });
  }
  const askKind = HOST_ASK_PATH.exec(pathname)?.[1];
  if (askKind && method === "DELETE") {
    if (!isAskKind(askKind)) return Response.json({ error: "Unknown request." }, { status: 404 });
    if (app.asks.resolve(askKind)) app.pushAsks();
    return new Response(null, { status: 204 });
  }
  if (pathname === "/api/host/poll" && method === "POST") return handleStartPoll(request, HOST_IDENTITY, app);
  const pollVoteId = HOST_POLL_VOTE_PATH.exec(pathname)?.[1];
  if (pollVoteId && method === "POST") return handleVote(request, pollVoteId, HOST_IDENTITY, app);
  const pollNextId = HOST_POLL_NEXT_PATH.exec(pathname)?.[1];
  if (pollNextId && method === "POST") return handleNextQuestion(request, pollNextId, HOST_IDENTITY, app);
  const pollCloseId = HOST_POLL_CLOSE_PATH.exec(pathname)?.[1];
  if (pollCloseId && method === "POST") return handleClosePoll(pollCloseId, app);

  if (pathname === "/api/host/chat" && method === "POST") {
    return handlePostMessage(request, HOST_IDENTITY, app.chat, app.onChatted);
  }
  const messageId = HOST_CHAT_MESSAGE_PATH.exec(pathname)?.[1];
  if (messageId && method === "DELETE") {
    return handleRemoveMessage(messageId, app.chat, app.publishChat);
  }
  if (pathname === "/api/host/banter" && method === "GET") return handleBanterReview(app);
  if (pathname === "/api/host/banter" && method === "POST") return handleDecideOnBanter(request, app);
  const banterId = HOST_BANTER_RETIRE_PATH.exec(pathname)?.[1];
  if (banterId && method === "POST") return handleRetireBanter(banterId, app);
  if (pathname === "/api/host/react" && method === "POST") {
    return handleReaction(app, request, HOST_IDENTITY.seatId, HOST_IDENTITY.name);
  }
  if (pathname === "/api/host/queue" && method === "POST") {
    return handleAddTrack(request, HOST_IDENTITY, app.queue, app.saved, app.playback.current?.track ?? null, app.onQueueChanged);
  }
  if (pathname === "/api/host/playlist" && method === "GET") return handlePreviewPlaylist(request, HOST_IDENTITY, app);
  if (pathname === "/api/host/queue/playlist" && method === "POST") return handleAddPlaylist(request, HOST_IDENTITY, app, () => actsAsHost(context));
  if (pathname === "/api/host/invites" && method === "GET") {
    return Response.json({ invites: listInviteViews(app.sessions, app.hostInviteBaseUrl()) });
  }
  if (pathname === "/api/host/invites" && method === "POST") {
    return handleCreateInvite(request, app.sessions, app.hostInviteBaseUrl(), app.onSessionsChanged);
  }
  if (pathname === "/api/host/people" && method === "GET") {
    return Response.json(isHost ? app.peopleView() : withoutDeviceDetails(app.peopleView()));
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
    return moveTrack(app, request, moveId, isHost);
  }
  const unpinId = HOST_TRACK_UNPIN_PATH.exec(pathname)?.[1];
  if (unpinId && method === "POST") {
    if (!app.queue.unpin(unpinId, app.playingSeatId())) return Response.json({ error: "That song isn't pinned." }, { status: 409 });
    app.publishRoom();
    return new Response(null, { status: 204 });
  }
  const inviteCode = HOST_INVITE_PATH.exec(pathname)?.[1];
  if (inviteCode && method === "DELETE") {
    return handleRevokeInvite(
      inviteCode,
      app.sessions,
      (seatId, unseated) => {
        if (unseated) app.sockets.kickGuest(unseated.tokenHash, "revoked");
        app.rememberedDevices.forgetSeat(seatId);
        app.removeHost(seatId);
        if (app.cohosts.remove(seatId)) app.publishRoom();
      },
      app.onSessionsChanged,
    );
  }
  return Response.json({ error: "Unknown host action." }, { status: 404 });
}

async function moveTrack(app: App, request: Request, trackId: string, isHost: boolean): Promise<Response> {
  const target = await readMoveTarget(request);
  if (!target) return Response.json({ error: BAD_MOVE_MESSAGE }, { status: 400 });
  const playingSeatId = app.playingSeatId();
  const placeOf = () => app.queue.tracks.findIndex((track) => track.id === trackId);
  const before = placeOf();
  const moved = "index" in target ? app.queue.moveTo(trackId, target.index, playingSeatId) : app.queue.move(trackId, target.direction, playingSeatId);
  if (!moved) {
    return Response.json({ error: "That song can't move that way." }, { status: 409 });
  }
  const isHostsSong = app.queue.tracks.find((track) => track.id === trackId)?.addedBy.seatId === HOST_IDENTITY.seatId;
  if (isHost && isHostsSong && placeOf() < before) app.postBanter(app.banter.movedOwnSongUp());
  app.publishRoom();
  return new Response(null, { status: 204 });
}

function swapAsHost(app: App, method: string, pathname: string, isHost: boolean): Response | null {
  if (method !== "POST") return null;
  const savedId = HOST_SAVED_TO_QUEUE_PATH.exec(pathname)?.[1] ?? EVERYONE_SAVED_TO_QUEUE_PATH.exec(pathname)?.[1];
  const queuedId = HOST_TRACK_TO_SAVED_PATH.exec(pathname)?.[1];
  if (!savedId && !queuedId) return null;
  if (!isHost) return Response.json({ error: "Only the host can switch songs between Up next and saved lists." }, { status: 403 });
  if (savedId) {
    const owner = app.saved.find(savedId)?.addedBy.seatId;
    return owner ? swapResponse(app.swapSavedIntoQueue(savedId, owner)) : swapResponse({ ok: false, reason: "not-found" });
  }
  const owner = app.queue.tracks.find((track) => track.id === queuedId)?.addedBy.seatId;
  return owner ? swapResponse(app.swapQueuedIntoSaved(queuedId!, owner)) : swapResponse({ ok: false, reason: "not-found" });
}

function appointCohost(app: App, seatId: string): Response {
  if (!app.sessions.listPeople().some((person) => person.seatId === seatId)) {
    return Response.json({ error: "That person has left." }, { status: 404 });
  }
  const appointed = app.cohosts.appoint(seatId, app.onlineGuestCount());
  if (!appointed.ok) {
    const error = appointed.reason === "already" ? "They're already a co-host." : "Every co-host slot is taken. More open up as more people join.";
    return Response.json({ error }, { status: 409 });
  }
  app.publishRoom();
  app.pushAsks();
  return new Response(null, { status: 204 });
}

// Playback lives in the deck's browser, so a co-host's pause or volume goes to the deck to carry out.
// What plays next is decided here, so a skip happens here, and is recorded as theirs.
async function control(app: App, request: Request, by: "host" | "co-host", session: Session | null): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { action?: unknown; volume?: unknown; trackId?: unknown } | null;
  const action = body?.action;
  if (typeof action !== "string" || !CONTROL_ACTIONS.has(action)) {
    return Response.json({ error: "Unknown control." }, { status: 400 });
  }
  const volume = body?.volume;
  if (action === "volume" && !(typeof volume === "number" && Number.isInteger(volume) && volume >= 0 && volume <= 100)) {
    return Response.json({ error: "Volume goes from 0 to 100." }, { status: 400 });
  }
  const trackId = body?.trackId;
  if (action === "skip" && typeof trackId !== "string") return Response.json({ error: "Say which song to skip." }, { status: 400 });
  if (!app.sockets.hasReadyPlayer) return Response.json({ error: "The deck isn't playing right now." }, { status: 409 });
  if (action === "skip") {
    const track = app.playback.current?.track;
    if (!app.playback.finish(trackId as string, by)) return Response.json({ error: "That song has already ended." }, { status: 409 });
    if (session && track && track.addedBy.seatId === session.seatId) app.postBanter(app.banter.skippedOwnSong(track.addedBy));
    app.onQueueChanged();
    return new Response(null, { status: 204 });
  }
  if (action === "pause" && by === "co-host") app.noteCohostPause();
  app.sockets.sendToPlayer(
    action === "volume" ? { type: "control", action: "volume", volume: volume as number } : { type: "control", action: action as "pause" | "resume" },
  );
  return new Response(null, { status: 202 });
}

async function setSongLimit(app: App, request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { minutes?: unknown } | null;
  const minutes = body?.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0 || minutes > MAX_SONG_MINUTES_LIMIT) {
    return Response.json({ error: `Pick 0 to ${MAX_SONG_MINUTES_LIMIT} minutes.` }, { status: 400 });
  }
  if (app.setSetting("maxSongMinutes", minutes)) app.publishRoom();
  return new Response(null, { status: 204 });
}
