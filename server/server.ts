import type { App } from "./app";
import { normalizeIp, readCookie, SESSION_COOKIE } from "./http";
import { actsAsHost, hostDeckRedirect, isHostOnly } from "./host-access";
import { isHostRequest, joinUrls } from "./network";
import { changedBeyondPosition } from "./playback";
import { applyPlayerCommand, parsePlayerCommand } from "./player-commands";
import type { RequestContext, RouteGroup } from "./routes/context";
import { guestRoutes } from "./routes/guest";
import { hostRoutes } from "./routes/host";
import { joinRoutes, turnAwayWaiting } from "./routes/join";
import type { SocketData } from "./sockets";
import { serveStatic } from "./static";

// What a deck on another device may send. The rest reports on the music, which only the host
// machine's deck plays; pausing and volume go through /api/host/control.
const REMOTE_DECK_COMMANDS = new Set(["skip", "done", "mode", "shared-qr", "song-limit", "shout-outs", "banter", "guest-banter", "queue-order", "lyrics", "guest-polls"]);

const ROUTE_GROUPS: RouteGroup[] = [joinRoutes, hostRoutes, guestRoutes];

/** Serves the API, the WebSockets and the pages on one port. Throws if the port is taken. */
export function serveOn(app: App, port: number) {
  return Bun.serve<SocketData>({
    port,
    hostname: "0.0.0.0",
    async fetch(request, server) {
      const { pathname } = new URL(request.url);
      const ip = normalizeIp(server.requestIP(request)?.address ?? "unknown");
      const seatToken = readCookie(request, SESSION_COOKIE);
      const hostOnly = isHostOnly(app, ip);
      // A seat taken here before this computer was host-only no longer counts.
      const session = hostOnly ? null : app.sessions.findByToken(seatToken);

      if (pathname === "/healthz") return Response.json({ ok: true });

      const context: RequestContext = { request, pathname, ip, seatToken, session, app };
      for (const routes of ROUTE_GROUPS) {
        const response = await routes(context);
        if (response) return response;
      }

      if (pathname === "/ws") {
        if (!session || !app.sessions.touch(session)) return new Response("Not seated", { status: 401 });
        app.saver.schedule();
        const data: SocketData = { role: "guest", tokenHash: session.tokenHash, seatId: session.seatId, name: session.name };
        return server.upgrade(request, { data }) ? undefined : new Response("Expected a WebSocket", { status: 426 });
      }

      if (pathname === "/ws/player") {
        if (!actsAsHost(context)) return new Response("Only the host can open the deck", { status: 403 });
        const data: SocketData = isHostRequest(request, ip) ? { role: "player" } : { role: "remote-deck", seatId: session!.seatId, tokenHash: session!.tokenHash };
        return server.upgrade(request, { data }) ? undefined : new Response("Expected a WebSocket", { status: 426 });
      }

      const redirect = hostOnly ? hostDeckRedirect(request, pathname, app.port) : null;
      if (redirect) return redirect;

      const asset = await serveStatic(pathname === "/host" ? "/player.html" : pathname);
      if (asset) return asset;

      return new Response("Not found", { status: 404 });
    },
    websocket: {
      open(socket) {
        if (socket.data.role === "guest") {
          app.sockets.attachGuest(socket, app.roomState(), app.chat.messages);
          // Everyone's "In the room" list (and the skip-vote threshold) changes with each arrival.
          app.publishRoom();
          app.pushAsks();
          return;
        }
        const join = { accessCode: app.sessions.accessCode, joinUrls: joinUrls(app.port) };
        if (socket.data.role === "player") app.sockets.attachPlayer(socket, join, app.roomState(), app.chat.messages);
        else app.sockets.attachRemoteDeck(socket, join, app.roomState(), app.chat.messages);
        app.pushActingHosts();
        app.pushAsks();
        app.publishRoom();
      },
      message(socket, raw) {
        const { data } = socket;
        if (data.role === "guest") return;
        if (data.role === "player" ? !app.sockets.isActivePlayer(socket) : !app.isHostDeck(data)) return;

        const command = parsePlayerCommand(raw);
        if (!command) {
          console.warn("Ignoring malformed player message:", String(raw).slice(0, 200));
          return;
        }

        if (data.role === "remote-deck" && !REMOTE_DECK_COMMANDS.has(command.type)) return;

        if (command.type === "shared-qr" || command.type === "volume") {
          const changed =
            command.type === "shared-qr"
              ? app.setSetting("sharedQr", command.enabled)
              : app.setSetting("volume", command.volume);
          if (changed) app.publishRoom();
          if (changed && command.type === "shared-qr" && !command.enabled) turnAwayWaiting(app);
          // The host moved the volume, so guests' asks for louder or quieter are answered.
          if (changed && command.type === "volume" && app.asks.resolve("louder", "quieter")) app.pushAsks();
          return;
        }

        if (command.type === "lyrics") {
          if (app.setSetting("lyrics", command.enabled)) app.publishRoom();
          return;
        }

        if (command.type === "guest-polls") {
          if (app.setSetting("guestPolls", command.enabled)) app.publishRoom();
          return;
        }

        if (command.type === "queue-order") {
          if (app.setQueueOrder(command.order)) app.publishRoom();
          return;
        }

        if (command.type === "shout-outs") {
          if (app.setSetting("shoutOuts", command.enabled)) app.publishRoom();
          return;
        }

        if (command.type === "banter" || command.type === "guest-banter") {
          if (app.setSetting(command.type === "banter" ? "banter" : "guestBanter", command.enabled)) app.publishRoom();
          return;
        }

        if (command.type === "song-limit") {
          if (app.setSetting("maxSongMinutes", command.minutes)) app.publishRoom();
          return;
        }

        if (command.type === "ready") {
          app.sockets.markPlayerReady(socket);
          app.playback.startIfIdle();
          app.publishRoom();
          return;
        }

        const before = app.playback.current;
        if (applyPlayerCommand(command, app.playback)) {
          if (command.type === "progress") {
            app.lookUpLyrics();
            // The host's song limit: reports arrive every few seconds, so a long song moves on
            // within moments of reaching it.
            if (app.playback.passedLimit(app.settings.maxSongMinutes * 60)) app.playback.finish(command.trackId);
            const now = app.playback.current;
            if (before?.status === "playing" && now?.status === "paused" && now.track.id === before.track.id) app.onPaused();
            if (now && !changedBeyondPosition(before, now)) {
              app.sockets.broadcastProgress(now);
              app.saver.schedule();
              return;
            }
          }
          // Only a started deck may begin the next song; changing the mode before pressing
          // Start must not quietly pull a track out of the queue.
          if (command.type !== "progress" && app.sockets.hasReadyPlayer) app.playback.startIfIdle();
          app.publishRoom();
        }
      },
      close(socket) {
        if (socket.data.role === "guest") {
          app.sockets.detach(socket);
          app.publishRoom();
          return;
        }
        if (app.sockets.detach(socket)) {
          app.playback.hostDisconnected();
          app.publishRoom();
        }
        if (socket.data.role === "remote-deck") app.pushActingHosts();
      },
    },
    error(error) {
      console.error("Request failed:", error);
      return new Response("Internal server error", { status: 500 });
    },
  });
}
