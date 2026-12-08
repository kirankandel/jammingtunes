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

export interface PeopleView {
  people: PersonRow[];
  bans: BanRow[];
}

export interface PeopleLookups {
  deviceName: (ip: string) => string | null;
  isOnline: (tokenHash: string) => boolean;
}

export function buildPeopleView(sessions: SessionStore, queue: TrackQueue, lookups: PeopleLookups): PeopleView {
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

export function handleRemovePerson(
  seatId: string,
  action: "kick" | "ban",
  sessions: SessionStore,
  onRemoved: (session: Session, action: "kick" | "ban") => void,
): Response {
  const removed = action === "ban" ? (sessions.ban(seatId)?.removed ?? null) : sessions.kick(seatId);
  if (!removed) return Response.json({ error: "That person has left." }, { status: 404 });
  onRemoved(removed, action);
  return new Response(null, { status: 204 });
}

export function handleUnban(banId: string, sessions: SessionStore, onChange: () => void): Response {
  if (!sessions.unban(banId)) return Response.json({ error: "That ban was already lifted." }, { status: 404 });
  onChange();
  return new Response(null, { status: 204 });
}
