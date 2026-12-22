// Who may use the host's controls: the host (from the host machine, or anyone they made a host, from
// that person's own device), or an active co-host from their phone.
// Personal invites stay with the host: their codes rejoin as that person, and revoking one
// removes whoever used it.
// Co-hosts get the host's party controls; anything not listed here stays with the host, so a new
// host route is host-only until someone decides a co-host should have it.

import { isHostRequest } from "./network";
import type { RequestContext } from "./routes/context";

/** Whether this request has the host's full powers. */
export function actsAsHost({ request, ip, session, app }: Pick<RequestContext, "request" | "ip" | "session" | "app">): boolean {
  return isHostRequest(request, ip) || (session !== null && app.hosts.includes(session));
}

const COHOST_ALLOWED: RegExp[] = [
  /^POST \/api\/host\/control$/,
  /^POST \/api\/host\/song-limit$/,
  /^DELETE \/api\/host\/queue\/[\w-]+$/,
  /^POST \/api\/host\/queue\/[\w-]+\/(move|unpin)$/,
  /^DELETE \/api\/host\/chat\/[\w-]+$/,
  /^POST \/api\/host\/poll\/[\w-]+\/close$/,
  /^DELETE \/api\/host\/asks\/[a-z]+$/,
  /^GET \/api\/host\/people$/,
  /^POST \/api\/host\/people\/[\w-]+\/(rename|kick|ban)$/,
  /^POST \/api\/host\/requests\/[\w-]+\/(approve|decline)$/,
  /^DELETE \/api\/host\/bans\/[\w-]+$/,
  /^(POST|DELETE) \/api\/host\/background$/,
];

const PERSON_ACTION = /^POST \/api\/host\/people\/([\w-]+)\/(rename|kick|ban)$/;

const HOST_ONLY_REASONS: { pattern: RegExp; reason: string }[] = [
  { pattern: /^POST \/api\/host\/new-session$/, reason: "Only the host can start a new session." },
  { pattern: /^[A-Z]+ \/api\/host\/cohosts(\/|$)/, reason: "Only the host can choose co-hosts." },
  { pattern: /^[A-Z]+ \/api\/host\/hosts(\/|$)/, reason: "Only the host can choose hosts." },
  // These act as "Host"; a co-host chats, reacts and adds songs as themselves from the guest page.
  { pattern: /^POST \/api\/host\/(chat|react|queue|poll)$/, reason: "Use your own chat, reactions and add box for that." },
  { pattern: /^POST \/api\/host\/poll\/[\w-]+\/vote$/, reason: "Vote in polls from your own chat." },
];

/** Null when a co-host may make this request, otherwise why not. */
export function cohostRefusal(method: string, pathname: string, outranks: (seatId: string) => boolean): string | null {
  const request = `${method} ${pathname}`;
  if (!COHOST_ALLOWED.some((pattern) => pattern.test(request))) {
    return HOST_ONLY_REASONS.find(({ pattern }) => pattern.test(request))?.reason ?? "Only the host can do that.";
  }
  const target = PERSON_ACTION.exec(request)?.[1];
  if (target && outranks(target)) return "Only the host can rename, kick or block a host or co-host.";
  return null;
}
