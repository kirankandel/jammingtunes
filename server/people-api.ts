import type { JoinRequest } from "./join-requests";
import type { TrackQueue } from "./queue";
import type { BanRecord, Session, SessionStore } from "./sessions";

// Callers must already have checked that the request comes from the host machine.

export interface PersonRow {
  seatId: string;
  name: string;
  ip: string;
  device: string | null;
  via: "code" | "invite";
  joinedAt: number;
  online: boolean;
  queued: number;
}

export type BanRow = Omit<BanRecord, "seatId">;

export interface WaitingRow {
  id: string;
  name: string;
  ip: string;
  device: string | null;
  createdAt: number;
}

export interface PeopleView {
  people: PersonRow[];
  bans: BanRow[];
  waiting: WaitingRow[];
}

// Co-hosts run the room from their phones but are guests too: they see names and status, never
// another guest's IP address or device.
type WithoutDevice<T> = Omit<T, "ip" | "device">;
export interface CohostPeopleView {
  people: WithoutDevice<PersonRow>[];
  bans: WithoutDevice<BanRow>[];
  waiting: WithoutDevice<WaitingRow>[];
}

export function withoutDeviceDetails(view: PeopleView): CohostPeopleView {
  const strip = <T extends { ip: string }>({ ip: _ip, device: _device, ...rest }: T & { device?: unknown }) => rest;
  return { people: view.people.map(strip), bans: view.bans.map(strip), waiting: view.waiting.map(strip) };
}

export interface PeopleLookups {
  deviceName: (ip: string) => string | null;
  isOnline: (tokenHash: string) => boolean;
}

export function buildPeopleView(
  sessions: SessionStore,
  queue: TrackQueue,
  waiting: readonly JoinRequest[],
  lookups: PeopleLookups,
): PeopleView {
  const queuedBySeat = new Map<string, number>();
  for (const track of queue.tracks) {
    queuedBySeat.set(track.addedBy.seatId, (queuedBySeat.get(track.addedBy.seatId) ?? 0) + 1);
  }
  return {
    people: sessions.listPeople().map(({ tokenHash, ...person }) => ({
      ...person,
      device: lookups.deviceName(person.ip),
      online: lookups.isOnline(tokenHash),
      queued: queuedBySeat.get(person.seatId) ?? 0,
    })),
    bans: sessions.listBans().map(({ seatId: _seatId, ...ban }) => ban),
    waiting: waiting.map((request) => ({ ...request, device: lookups.deviceName(request.ip) })),
  };
}

const RENAME_FAILURES = {
  "not-found": { status: 404, message: "That person has left." },
  "invalid-name": { status: 400, message: "Use 1–24 letters or numbers for the name." },
  "name-taken": { status: 409, message: "Someone already has that name, or an invite for it exists." },
} as const;

export async function handleRename(
  request: Request,
  seatId: string,
  sessions: SessionStore,
  onRenamed: (session: Session) => void,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  if (typeof body?.name !== "string") return Response.json({ error: "Send a name." }, { status: 400 });

  const result = sessions.rename(seatId, body.name);
  if (!result.ok) {
    const { status, message } = RENAME_FAILURES[result.reason];
    return Response.json({ error: message, reason: result.reason }, { status });
  }
  onRenamed(result.session);
  return Response.json({ name: result.session.name });
}

// A suspension longer than a day is really a ban; the deck offers both.
export const MAX_SUSPEND_MINUTES = 24 * 60;

export type RemoveAction = "kick" | "ban" | "suspend";

export function handleKick(seatId: string, sessions: SessionStore, onRemoved: (session: Session, action: RemoveAction) => void): Response {
  const removed = sessions.kick(seatId);
  if (!removed) return Response.json({ error: "That person has left." }, { status: 404 });
  onRemoved(removed, "kick");
  return new Response(null, { status: 204 });
}

// Body: {} bans for the rest of the session; { minutes } suspends for that long.
export async function handleBan(
  request: Request,
  seatId: string,
  sessions: SessionStore,
  onRemoved: (session: Session, action: RemoveAction) => void,
): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as { minutes?: unknown } | null;
  const minutes = body?.minutes;
  if (minutes !== undefined && !(Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= MAX_SUSPEND_MINUTES)) {
    return Response.json({ error: `Suspend for 1 to ${MAX_SUSPEND_MINUTES} minutes.` }, { status: 400 });
  }
  const durationMs = minutes === undefined ? null : (minutes as number) * 60_000;
  const result = sessions.ban(seatId, durationMs);
  if (!result) return Response.json({ error: "That person has left." }, { status: 404 });
  onRemoved(result.removed, durationMs === null ? "ban" : "suspend");
  return new Response(null, { status: 204 });
}

export function handleUnban(banId: string, sessions: SessionStore, onChange: () => void): Response {
  if (!sessions.unban(banId)) return Response.json({ error: "That ban was already lifted." }, { status: 404 });
  onChange();
  return new Response(null, { status: 204 });
}
