import { handleJoin, handleMe, normalizeIp, readCookie, SESSION_COOKIE } from "./http";
import { handleCreateInvite, handleRevokeInvite, listInviteViews } from "./host-api";
import { buildInvite, inviteBaseUrl } from "./invite";
import { findLanAddresses, isHostRequest, joinUrls } from "./network";
import { Playback } from "./playback";
import { applyPlayerCommand, parsePlayerCommand } from "./player-commands";
import { TrackQueue } from "./queue";
import { handleAddTrack, handleRemoveTrack, HOST_IDENTITY } from "./queue-api";
import { createAccessCode, SessionStore } from "./sessions";
import { SocketRegistry, type RoomState, type SocketData } from "./sockets";
import { serveStatic } from "./static";

const DEFAULT_PORT = 5001;
const port = Number(process.env.PORT ?? DEFAULT_PORT);

const sessions = new SessionStore(createAccessCode());
const sockets = new SocketRegistry();
const queue = new TrackQueue();
const playback = new Playback(queue);
let sharedQrEnabled = true;

const TRACK_PATH = /^\/api\/queue\/([\w-]+)$/;
const HOST_INVITE_PATH = /^\/api\/host\/invites\/(\d{6})$/;

// Invite links must work from other devices, so the host's links always use the LAN address.
function hostInviteBaseUrl(): string {
  return inviteBaseUrl(null, joinUrls(port), port);
}

function pushInvitesToHost(): void {
  sockets.sendToPlayer({ type: "invites", invites: listInviteViews(sessions, hostInviteBaseUrl()) });
}

function isNowPlaying(videoId: string): boolean {
  return playback.current?.track.videoId === videoId;
}

function roomState(): RoomState {
  return { queue: queue.tracks, nowPlaying: playback.current, mode: playback.mode, sharedQr: sharedQrEnabled };
}

function onQueueChanged(): void {
  if (sockets.hasReadyPlayer) playback.startIfIdle();
  sockets.broadcastRoom(roomState());
}

const server = Bun.serve<SocketData>({
  port,
  hostname: "0.0.0.0",
  async fetch(request, server) {
    const { pathname } = new URL(request.url);
    const ip = normalizeIp(server.requestIP(request)?.address ?? "unknown");
    const session = sessions.findByToken(readCookie(request, SESSION_COOKIE));

    if (pathname === "/healthz") return Response.json({ ok: true });

    if (pathname === "/api/join" && request.method === "POST") {
      const response = await handleJoin(request, ip, sessions, (replaced) => sockets.kickGuest(replaced.token));
      if (response.ok) pushInvitesToHost();
      return response;
    }

    if (pathname === "/api/me" && request.method === "GET") return handleMe(session);

    // The shared session QR. Guests only get it while the host allows sharing; the host
    // always can, so the deck can preview it before switching sharing back on.
    if (pathname === "/api/invite" && request.method === "GET") {
      const isHost = isHostRequest(request, ip);
      if (!session && !isHost) return Response.json({ error: "Join the session first." }, { status: 401 });
      if (!isHost && !sharedQrEnabled) {
        return Response.json({ error: "The host has turned off sharing." }, { status: 403 });
      }
      const baseUrl = inviteBaseUrl(request.headers.get("host"), joinUrls(port), port);
      return Response.json(buildInvite(baseUrl, sessions.accessCode));
    }

    if (pathname.startsWith("/api/host/")) {
      if (!isHostRequest(request, ip)) return Response.json({ error: "Only the host machine can do that." }, { status: 403 });

      if (pathname === "/api/host/queue" && request.method === "POST") {
        return handleAddTrack(request, HOST_IDENTITY, queue, isNowPlaying, onQueueChanged);
      }
      if (pathname === "/api/host/invites" && request.method === "GET") {
        return Response.json({ invites: listInviteViews(sessions, hostInviteBaseUrl()) });
      }
      if (pathname === "/api/host/invites" && request.method === "POST") {
        return handleCreateInvite(request, sessions, hostInviteBaseUrl(), pushInvitesToHost);
      }
      const inviteMatch = HOST_INVITE_PATH.exec(pathname);
      if (inviteMatch?.[1] && request.method === "DELETE") {
        return handleRevokeInvite(inviteMatch[1], sessions, (unseated) => sockets.kickGuest(unseated.token, "revoked"), pushInvitesToHost);
      }
      return Response.json({ error: "Unknown host action." }, { status: 404 });
    }

    if (pathname.startsWith("/api/queue") && !session) {
      return Response.json({ error: "Join the session first." }, { status: 401 });
    }

    if (pathname === "/api/queue" && request.method === "POST" && session) {
      const addedBy = { seatId: session.seatId, name: session.name };
      return handleAddTrack(request, addedBy, queue, isNowPlaying, onQueueChanged);
    }

    const trackMatch = TRACK_PATH.exec(pathname);
    if (trackMatch?.[1] && request.method === "DELETE" && session) {
      return handleRemoveTrack(trackMatch[1], session.seatId, queue, onQueueChanged);
    }

    if (pathname === "/ws") {
      if (!session) return new Response("Not seated", { status: 401 });
      const data: SocketData = { role: "guest", token: session.token, seatId: session.seatId, name: session.name };
      return server.upgrade(request, { data }) ? undefined : new Response("Expected a WebSocket", { status: 426 });
    }

    if (pathname === "/ws/player") {
      if (!isHostRequest(request, ip)) return new Response("The player only runs on the host machine", { status: 403 });
      const data: SocketData = { role: "player" };
      return server.upgrade(request, { data }) ? undefined : new Response("Expected a WebSocket", { status: 426 });
    }

    const asset = await serveStatic(pathname);
    if (asset) return asset;

    return new Response("Not found", { status: 404 });
  },
  websocket: {
    open(socket) {
      if (socket.data.role === "guest") return sockets.attachGuest(socket, roomState());
      sockets.attachPlayer(socket, { accessCode: sessions.accessCode, joinUrls: joinUrls(port) }, roomState());
    },
    message(socket, raw) {
      if (socket.data.role !== "player" || !sockets.isActivePlayer(socket)) return;

      const command = parsePlayerCommand(raw);
      if (!command) {
        console.warn("Ignoring malformed player message:", String(raw).slice(0, 200));
        return;
      }

      if (command.type === "shared-qr") {
        if (command.enabled !== sharedQrEnabled) {
          sharedQrEnabled = command.enabled;
          sockets.broadcastRoom(roomState());
        }
        return;
      }

      if (command.type === "ready") {
        sockets.markPlayerReady(socket);
        playback.startIfIdle();
        sockets.broadcastRoom(roomState());
        return;
      }

      if (applyPlayerCommand(command, playback)) {
        if (command.type !== "progress") playback.startIfIdle();
        sockets.broadcastRoom(roomState());
      }
    },
    close(socket) {
      if (sockets.detach(socket) && playback.hostDisconnected()) sockets.broadcastRoom(roomState());
    },
  },
  error(error) {
    console.error("Request failed:", error);
    return new Response("Internal server error", { status: 500 });
  },
});

printBanner(server.port ?? port, sessions.accessCode);

function printBanner(activePort: number, accessCode: string): void {
  const addresses = findLanAddresses();
  console.log("\n  JammingTunes is live\n");
  console.log(`  Session code   ${accessCode.slice(0, 3)} ${accessCode.slice(3)}`);
  console.log(`  Player         http://localhost:${activePort}/player.html   (open on this machine)\n`);
  for (const { interfaceName, address } of addresses) {
    console.log(`  Guests join at http://${address}:${activePort}   (${interfaceName})`);
  }
  if (addresses.length === 0) {
    console.log("  No network connection found — only this machine can join.");
  }
  console.log("");
}
