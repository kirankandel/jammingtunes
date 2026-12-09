import { REMEMBER_FOR_MS } from "./remembered-devices";
import { SEAT_LIFETIME_MS, type JoinFailure, type Session, type SessionStore, type SharedCodePolicy } from "./sessions";

export const SESSION_COOKIE = "jt_seat";

// Long enough to outlast a party with the browser closed; renewed on every visit (see handleMe),
// so an active guest never expires mid-session.
const SEAT_COOKIE_MAX_AGE_SECONDS = SEAT_LIFETIME_MS / 1000;

// Plain http on a LAN, so no Secure flag; HttpOnly keeps it from page scripts and
// SameSite=Strict keeps other sites from riding on it.
export function seatCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SEAT_COOKIE_MAX_AGE_SECONDS}`;
}

export const DEVICE_COOKIE = "jt_device";

// Lets a device that joined before skip the code next time (see remembered-devices.ts).
export function deviceCookie(key: string): string {
  return `${DEVICE_COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${REMEMBER_FOR_MS / 1000}`;
}

/** A JSON answer that sets several cookies at once. */
export function jsonWithCookies(body: unknown, cookies: string[]): Response {
  const headers = new Headers();
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return Response.json(body, { headers });
}

export function joinFailureMessage(reason: JoinFailure): string {
  return FAILURE_RESPONSES[reason].message;
}

const FAILURE_RESPONSES: Record<JoinFailure, { status: number; message: string }> = {
  "bad-code": { status: 401, message: "That code doesn't match this session." },
  "invalid-name": { status: 400, message: "Use 1–24 letters or numbers for your name." },
  "name-taken": { status: 409, message: "Someone in the room already has that name." },
  "too-many-attempts": { status: 429, message: "Too many wrong codes. Wait a minute and try again." },
  banned: { status: 403, message: "The host has removed you from this session." },
  "invite-only": { status: 403, message: "This session is invite-only. Ask the host for a personal invite." },
};

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return undefined;
}

// Bun reports IPv4 clients on a dual-stack socket as "::ffff:192.168.1.5".
export function normalizeIp(address: string): string {
  return address.startsWith("::ffff:") ? address.slice(7) : address;
}

export interface JoinHooks {
  sharedCode: SharedCodePolicy;
  onTakeover: (replaced: Session) => void;
  // Files a request for the host and answers the guest (202 with the request id, or an error).
  requestApproval: (name: string, ip: string) => Response;
  // Remembers the device that just took a seat; returns the cookie that does it.
  rememberDevice: (session: Session) => string;
}

export async function handleJoin(request: Request, ip: string, store: SessionStore, hooks: JoinHooks): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body || typeof body.code !== "string" || typeof body.name !== "string") {
    return Response.json({ error: "Send a code and a name." }, { status: 400 });
  }

  const result = store.join(body.code, body.name, ip, hooks.sharedCode);
  if (!result.ok && result.reason === "needs-approval") return hooks.requestApproval(result.name, ip);
  if (!result.ok) {
    const { status, message } = FAILURE_RESPONSES[result.reason];
    return Response.json({ error: message, reason: result.reason }, { status });
  }

  for (const replaced of result.replaced) hooks.onTakeover(replaced);

  return jsonWithCookies({ name: result.session.name, returning: result.replaced.length > 0 }, [
    seatCookie(result.token),
    hooks.rememberDevice(result.session),
  ]);
}

// The server only keeps token hashes, so renewal re-sends the token the browser just presented.
export function handleMe(session: Session | null, token: string | undefined): Response {
  if (!session || !token) return Response.json({ error: "Not seated." }, { status: 401 });
  return Response.json({ name: session.name }, { headers: { "Set-Cookie": seatCookie(token) } });
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
