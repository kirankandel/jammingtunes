import { handleJoin, handleMe, normalizeIp, readCookie, SESSION_COOKIE } from "./http";
import { handleCreateInvite, handleRevokeInvite, listInviteViews } from "./host-api";
import { buildInvite, inviteBaseUrl } from "./invite";
import { findLanAddresses, isHostRequest, joinUrls } from "./network";
import { DeviceNames } from "./device-names";
import { createDebouncedSaver, SnapshotStore, type HostSettings, type Snapshot } from "./persistence";
import { Playback } from "./playback";
import { buildPeopleView, handleBan, handleKick, handleRename, handleUnban, type RemoveAction } from "./people-api";
import { applyPlayerCommand, parsePlayerCommand } from "./player-commands";
import { TrackQueue } from "./queue";
import { handleAddTrack, handleHostRemoveTrack, handleRemoveTrack, HOST_IDENTITY } from "./queue-api";
import { createAccessCode, SessionStore, type Session } from "./sessions";
import { SocketRegistry, type RoomState, type SocketData } from "./sockets";
import { serveStatic } from "./static";

const DEFAULT_PORT = 5001;
const port = Number(process.env.PORT ?? DEFAULT_PORT);

const sessions = new SessionStore(createAccessCode());
const sockets = new SocketRegistry();
const queue = new TrackQueue();
const playback = new Playback(queue);
const settings: HostSettings = { sharedQr: true, volume: 80 };
const devices = new DeviceNames(pushPeople);

const snapshots = new SnapshotStore();
const resumed = restoreSavedSession(snapshots.load());
const saver = createDebouncedSaver(() => snapshots.save(takeSnapshot()));

function takeSnapshot(): Snapshot {
  return {
    sessions: sessions.toSnapshot(),
    queue: [...queue.tracks],
    playback: playback.toSnapshot(),
    settings: { ...settings },
  };
}

function restoreSavedSession(snapshot: Snapshot | null): boolean {
  if (!snapshot) return false;
  sessions.restore(snapshot.sessions);
  queue.restore(snapshot.queue);
  playback.restore(snapshot.playback);
  Object.assign(settings, snapshot.settings);
  return true;
}

// Everyone, every invite and the queue are dropped and a new code is issued; the host's
// preferences (mode, sharing, volume) carry over because they belong to the host, not the party.
function startNewSession(): void {
  sockets.kickAllGuests("session-ended");
  sessions.reset(createAccessCode());
  queue.clear();
  playback.clear();
  snapshots.save(takeSnapshot());
  printBanner(server.port ?? port, sessions.accessCode, false);
}

const TRACK_PATH = /^\/api\/queue\/([\w-]+)$/;
const HOST_INVITE_PATH = /^\/api\/host\/invites\/(\d{6})$/;
const HOST_PERSON_PATH = /^\/api\/host\/people\/([\w-]+)\/(rename|kick|ban)$/;
const HOST_BAN_PATH = /^\/api\/host\/bans\/([\w-]+)$/;
const HOST_TRACK_PATH = /^\/api\/host\/queue\/([\w-]+)$/;

// Invite links must work from other devices, so the host's links always use the LAN address.
function hostInviteBaseUrl(): string {
  return inviteBaseUrl(null, joinUrls(port), port);
}

// Seats or invites changed: the deck's invite list needs refreshing and the session saving.
function onSessionsChanged(): void {
  activeBans = sessions.listBans().length;
  sockets.sendToPlayer({ type: "invites", invites: listInviteViews(sessions, hostInviteBaseUrl()) });
  pushPeople();
  saver.schedule();
}

function peopleView() {
  return buildPeopleView(sessions, queue, {
    deviceName: (ip) => devices.get(ip),
    isOnline: (tokenHash) => sockets.isOnline(tokenHash),
  });
}

// The deck's People list: who is seated, online, and how many songs each has waiting.
function pushPeople(): void {
  sockets.sendToPlayer({ type: "people", people: peopleView() });
}

// Room state changed: tell everyone and save. Queue counts in People change with it.
function publishRoom(): void {
  sockets.broadcastRoom(roomState());
  pushPeople();
  saver.schedule();
}

function onPersonRenamed(person: Session): void {
  sockets.renameGuest(person.tokenHash, person.name);
  queue.renameOwner(person.seatId, person.name);
  playback.renameOwner(person.seatId, person.name);
  onSessionsChanged();
  publishRoom();
}

// A ban also clears the songs they had waiting; kicked or suspended people keep theirs, since they may return.
function onPersonRemoved(person: Session, action: RemoveAction): void {
  sockets.kickGuest(person.tokenHash, "removed");
  if (action === "ban") queue.removeAllBy(person.seatId);
  onSessionsChanged();
  publishRoom();
}

function roomState(): RoomState {
  return {
    queue: queue.tracks,
    nowPlaying: playback.current,
    mode: playback.mode,
    sharedQr: settings.sharedQr,
    volume: settings.volume,
  };
}

function onQueueChanged(): void {
  if (sockets.hasReadyPlayer) playback.startIfIdle();
  publishRoom();
}

const server = Bun.serve<SocketData>({
  port,
  hostname: "0.0.0.0",
  async fetch(request, server) {
    const { pathname } = new URL(request.url);
    const ip = normalizeIp(server.requestIP(request)?.address ?? "unknown");
    const seatToken = readCookie(request, SESSION_COOKIE);
    const session = sessions.findByToken(seatToken);

    if (pathname === "/healthz") return Response.json({ ok: true });

    if (pathname === "/api/join" && request.method === "POST") {
      const response = await handleJoin(request, ip, sessions, (replaced) => sockets.kickGuest(replaced.tokenHash));
      if (response.ok) onSessionsChanged();
      return response;
    }

    if (pathname === "/api/me" && request.method === "GET") {
      if (session && sessions.touch(session)) saver.schedule();
      return handleMe(session, seatToken);
    }

    // The shared session QR. Guests only get it while the host allows sharing; the host
    // always can, so the deck can preview it before switching sharing back on.
    if (pathname === "/api/invite" && request.method === "GET") {
      const isHost = isHostRequest(request, ip);
      if (!session && !isHost) return Response.json({ error: "Join the session first." }, { status: 401 });
      if (!isHost && !settings.sharedQr) {
        return Response.json({ error: "The host has turned off sharing." }, { status: 403 });
      }
      const baseUrl = inviteBaseUrl(request.headers.get("host"), joinUrls(port), port);
      return Response.json(buildInvite(baseUrl, sessions.accessCode));
    }

    if (pathname.startsWith("/api/host/")) {
      if (!isHostRequest(request, ip)) return Response.json({ error: "Only the host machine can do that." }, { status: 403 });

      if (pathname === "/api/host/new-session" && request.method === "POST") {
        startNewSession();
        return new Response(null, { status: 204 });
      }
      if (pathname === "/api/host/queue" && request.method === "POST") {
        return handleAddTrack(request, HOST_IDENTITY, queue, playback.current?.track ?? null, onQueueChanged);
      }
      if (pathname === "/api/host/invites" && request.method === "GET") {
        return Response.json({ invites: listInviteViews(sessions, hostInviteBaseUrl()) });
      }
      if (pathname === "/api/host/invites" && request.method === "POST") {
        return handleCreateInvite(request, sessions, hostInviteBaseUrl(), onSessionsChanged);
      }
      if (pathname === "/api/host/people" && request.method === "GET") {
        return Response.json(peopleView());
      }
      const personMatch = HOST_PERSON_PATH.exec(pathname);
      if (personMatch?.[1] && personMatch[2] && request.method === "POST") {
        const [, seatId, action] = personMatch;
        if (action === "rename") return handleRename(request, seatId, sessions, onPersonRenamed);
        if (action === "ban") return handleBan(request, seatId, sessions, onPersonRemoved);
        return handleKick(seatId, sessions, onPersonRemoved);
      }
      const banMatch = HOST_BAN_PATH.exec(pathname);
      if (banMatch?.[1] && request.method === "DELETE") {
        return handleUnban(banMatch[1], sessions, onSessionsChanged);
      }
      const hostTrackMatch = HOST_TRACK_PATH.exec(pathname);
      if (hostTrackMatch?.[1] && request.method === "DELETE") {
        return handleHostRemoveTrack(hostTrackMatch[1], queue, onQueueChanged);
      }
      const inviteMatch = HOST_INVITE_PATH.exec(pathname);
      if (inviteMatch?.[1] && request.method === "DELETE") {
        return handleRevokeInvite(inviteMatch[1], sessions, (unseated) => sockets.kickGuest(unseated.tokenHash, "revoked"), onSessionsChanged);
      }
      return Response.json({ error: "Unknown host action." }, { status: 404 });
    }

    if (pathname.startsWith("/api/queue") && !session) {
      return Response.json({ error: "Join the session first." }, { status: 401 });
    }

    if (pathname === "/api/queue" && request.method === "POST" && session) {
      const addedBy = { seatId: session.seatId, name: session.name };
      return handleAddTrack(request, addedBy, queue, playback.current?.track ?? null, onQueueChanged);
    }

    const trackMatch = TRACK_PATH.exec(pathname);
    if (trackMatch?.[1] && request.method === "DELETE" && session) {
      return handleRemoveTrack(trackMatch[1], session.seatId, queue, onQueueChanged);
    }

    if (pathname === "/ws") {
      if (!session || !sessions.touch(session)) return new Response("Not seated", { status: 401 });
      saver.schedule();
      const data: SocketData = { role: "guest", tokenHash: session.tokenHash, seatId: session.seatId, name: session.name };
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
      if (socket.data.role === "guest") {
        sockets.attachGuest(socket, roomState());
        pushPeople();
        return;
      }
      sockets.attachPlayer(socket, { accessCode: sessions.accessCode, joinUrls: joinUrls(port) }, roomState());
      pushPeople();
    },
    message(socket, raw) {
      if (socket.data.role !== "player" || !sockets.isActivePlayer(socket)) return;

      const command = parsePlayerCommand(raw);
      if (!command) {
        console.warn("Ignoring malformed player message:", String(raw).slice(0, 200));
        return;
      }

      if (command.type === "shared-qr" || command.type === "volume") {
        const changed =
          command.type === "shared-qr" ? setSetting("sharedQr", command.enabled) : setSetting("volume", command.volume);
        if (changed) publishRoom();
        return;
      }

      if (command.type === "ready") {
        sockets.markPlayerReady(socket);
        playback.startIfIdle();
        publishRoom();
        return;
      }

      if (applyPlayerCommand(command, playback)) {
        // Only a started deck may begin the next song; changing the mode before pressing
        // Start must not quietly pull a track out of the queue.
        if (command.type !== "progress" && sockets.hasReadyPlayer) playback.startIfIdle();
        publishRoom();
      }
    },
    close(socket) {
      if (socket.data.role === "guest") {
        sockets.detach(socket);
        pushPeople();
        return;
      }
      if (sockets.detach(socket) && playback.hostDisconnected()) publishRoom();
    },
  },
  error(error) {
    console.error("Request failed:", error);
    return new Response("Internal server error", { status: 500 });
  },
});

// Suspensions lift on their own; refresh the deck's list (and the save) when one does.
const SUSPENSION_CHECK_MS = 30_000;
let activeBans = sessions.listBans().length;
setInterval(() => {
  const now = sessions.listBans().length;
  if (now === activeBans) return;
  activeBans = now;
  onSessionsChanged();
}, SUSPENSION_CHECK_MS).unref();

printBanner(server.port ?? port, sessions.accessCode, resumed);
console.log(`  Session saved to ${snapshots.path}\n`);

// Save whatever is pending before exiting, so Ctrl+C never loses the last change.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    saver.flush();
    snapshots.close();
    process.exit(0);
  });
}

function setSetting<K extends keyof HostSettings>(key: K, value: HostSettings[K]): boolean {
  if (settings[key] === value) return false;
  settings[key] = value;
  return true;
}

function printBanner(activePort: number, accessCode: string, resumedSession: boolean): void {
  const addresses = findLanAddresses();
  console.log(resumedSession ? "\n  JammingTunes is live (resumed the saved session)\n" : "\n  JammingTunes is live (new session)\n");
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
