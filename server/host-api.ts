import { buildInvite, type Invite } from "./invite";
import type { Session, SessionStore } from "./sessions";

// Callers must already have checked that the request comes from the host machine.

export interface HostInviteView extends Invite {
  joined: boolean;
}

const CREATE_FAILURES = {
  "invalid-name": { status: 400, message: "Use 1–24 letters or numbers for the name." },
  "name-taken": { status: 409, message: "Someone already has that name, or an invite for it exists." },
} as const;

export function listInviteViews(sessions: SessionStore, baseUrl: string): HostInviteView[] {
  return sessions.listInvites().map((invite) => ({
    ...buildInvite(baseUrl, invite.code, invite.name),
    joined: invite.joined,
  }));
}

export async function handleCreateInvite(
  request: Request,
  sessions: SessionStore,
  baseUrl: string,
  onChange: () => void,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  if (typeof body?.name !== "string") return Response.json({ error: "Send a name." }, { status: 400 });

  const result = sessions.createInvite(body.name);
  if (!result.ok) {
    const { status, message } = CREATE_FAILURES[result.reason];
    return Response.json({ error: message, reason: result.reason }, { status });
  }

  onChange();
  const invite: HostInviteView = { ...buildInvite(baseUrl, result.invite.code, result.invite.name), joined: false };
  return Response.json({ invite }, { status: 201 });
}

export function handleRevokeInvite(
  code: string,
  sessions: SessionStore,
  // Called for every revoked invite, with whoever was using it if they were seated, so the seat's
  // remembered devices and co-host role go even when the person is away.
  onRevoked: (seatId: string, unseated: Session | null) => void,
  onChange: () => void,
): Response {
  const result = sessions.revokeInvite(code);
  if (!result.revoked) return Response.json({ error: "That invite doesn't exist." }, { status: 404 });
  onRevoked(result.seatId, result.unseated);
  onChange();
  return new Response(null, { status: 204 });
}
