// Who may use the host's controls: the host machine, or an active co-host from their phone.
// Personal invites stay with the host: their codes rejoin as that person, and revoking one
// removes whoever used it.
// Co-hosts get the host's party controls; anything not listed here stays with the host, so a new
// host route is host-only until someone decides a co-host should have it.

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
  // These act as "Host"; a co-host chats, reacts and adds songs as themselves from the guest page.
  { pattern: /^POST \/api\/host\/(chat|react|queue|poll)$/, reason: "Use your own chat, reactions and add box for that." },
  { pattern: /^POST \/api\/host\/poll\/[\w-]+\/vote$/, reason: "Vote in polls from your own chat." },
];

/** Null when a co-host may make this request, otherwise why not. */
export function cohostRefusal(method: string, pathname: string, isCohost: (seatId: string) => boolean): string | null {
  const request = `${method} ${pathname}`;
  if (!COHOST_ALLOWED.some((pattern) => pattern.test(request))) {
    return HOST_ONLY_REASONS.find(({ pattern }) => pattern.test(request))?.reason ?? "Only the host can do that.";
  }
  const target = PERSON_ACTION.exec(request)?.[1];
  if (target && isCohost(target)) return "Only the host can rename, kick or block a co-host.";
  return null;
}
