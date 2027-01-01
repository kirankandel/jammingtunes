import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session } from "../sessions";

// The App saves to JT_DATA_DIR, so each run gets a throwaway folder before the App is loaded.
const dataDir = mkdtempSync(join(tmpdir(), "jt-host-routes-"));
process.env.JT_DATA_DIR = dataDir;
const { App } = await import("../app");
const { hostRoutes } = await import("./host");
const { guestRoutes } = await import("./guest");
const { joinRoutes } = await import("./join");

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

let app: InstanceType<typeof App>;
let emma: Session;
let jack: Session;

function seat(name: string, ip: string): Session {
  const invite = app.sessions.createInvite(name);
  if (!invite.ok) throw new Error(`Couldn't invite ${name}`);
  const joined = app.sessions.join(invite.invite.code, "", ip);
  if (!joined.ok) throw new Error(`Couldn't seat ${name}`);
  return joined.session;
}

// A request from a phone on the LAN, or (with no session) from the host machine itself.
async function call(method: string, path: string, session: Session | null, body?: unknown): Promise<Response> {
  const fromHost = session === null;
  const url = fromHost ? `http://localhost:3000${path}` : `http://192.168.1.50:3000${path}`;
  const request = new Request(url, {
    method,
    headers: { Host: new URL(url).host, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await hostRoutes({ request, pathname: path, ip: fromHost ? "127.0.0.1" : session.ip, seatToken: undefined, session, app });
  if (!response) throw new Error(`No host route answered ${method} ${path}`);
  return response;
}

beforeEach(() => {
  app = new App({ youtubeApiKey: null, onNewSession: () => {}, onNetworkChange: () => {} });
  app.startNewSession();
  emma = seat("Emma", "192.168.1.50");
  jack = seat("Jack", "192.168.1.51");
});

describe("host routes for co-hosts", () => {
  test("a guest who isn't a co-host is refused", async () => {
    const response = await call("POST", "/api/host/song-limit", emma, { minutes: 20 });
    expect(response.status).toBe(403);
    expect(app.settings.maxSongMinutes).not.toBe(20);
  });

  test("the host appoints a co-host, who can then use the host's controls", async () => {
    expect((await call("POST", `/api/host/cohosts/${emma.seatId}`, null)).status).toBe(204);
    expect((await call("POST", "/api/host/song-limit", emma, { minutes: 20 })).status).toBe(204);
    expect(app.settings.maxSongMinutes).toBe(20);
    expect((await call("GET", "/api/host/people", emma)).status).toBe(200);
  });

  test("host-only powers stay with the host", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    await call("POST", `/api/host/cohosts/${jack.seatId}`, null);
    expect((await call("POST", "/api/host/new-session", emma)).status).toBe(403);
    expect((await call("DELETE", `/api/host/cohosts/${jack.seatId}`, emma)).status).toBe(403);
    expect((await call("POST", `/api/host/people/${jack.seatId}/kick`, emma)).status).toBe(403);
    expect(app.sessions.listPeople().some((person) => person.seatId === jack.seatId)).toBe(true);
  });

  test("a co-host can kick a guest", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", `/api/host/people/${jack.seatId}/kick`, emma)).status).toBe(204);
    expect(app.sessions.listPeople().some((person) => person.seatId === jack.seatId)).toBe(false);
  });

  test("removing a co-host takes their powers away at once", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    await call("DELETE", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", "/api/host/song-limit", emma, { minutes: 20 })).status).toBe(403);
  });

  test("playback controls need a deck to carry them out", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", "/api/host/control", emma, { action: "pause" })).status).toBe(409);
    expect((await call("POST", "/api/host/control", emma, { action: "explode" })).status).toBe(400);
    expect((await call("POST", "/api/host/control", emma, { action: "volume", volume: 101 })).status).toBe(400);
  });

  test("a co-host's skip is recorded as theirs, and only skips the song they meant", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    for (const n of [1, 2]) app.queue.add({ videoId: `vid0000000${n}`, title: `Song ${n}`, channel: "A", embeddable: true }, jack);
    const deck = { data: { role: "player" }, send: () => 0, close: () => {} } as unknown as Parameters<typeof app.sockets.markPlayerReady>[0];
    app.sockets.attachPlayer(deck, { accessCode: "", joinUrls: [] }, app.roomState(), []);
    app.sockets.markPlayerReady(deck);
    app.playback.startIfIdle();
    const skip = { action: "skip", trackId: app.playback.current!.track.id };

    expect((await call("POST", "/api/host/control", emma, { action: "skip" })).status).toBe(400);
    expect((await call("POST", "/api/host/control", emma, skip)).status).toBe(204);
    expect(app.playback.history[0]).toMatchObject({ title: "Song 1", skippedBy: "co-host" });
    expect((await call("POST", "/api/host/control", emma, skip)).status).toBe(409);
    expect(app.playback.current?.track.title).toBe("Song 2");
  });

  test("personal invites stay with the host: a co-host can't list, create or revoke them", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    const invite = app.sessions.createInvite("Olivia");
    if (!invite.ok) throw new Error("Couldn't invite Olivia");
    expect((await call("GET", "/api/host/invites", emma)).status).toBe(403);
    expect((await call("POST", "/api/host/invites", emma, { name: "Liam" })).status).toBe(403);
    expect((await call("DELETE", `/api/host/invites/${invite.invite.code}`, emma)).status).toBe(403);
  });

  test("a co-host sees names, not other guests' addresses or devices", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    const forCohost = JSON.stringify(await (await call("GET", "/api/host/people", emma)).json());
    expect(forCohost).toContain("Jack");
    expect(forCohost).not.toContain(jack.ip);
    expect(JSON.stringify(await (await call("GET", "/api/host/people", null)).json())).toContain(jack.ip);
  });

  test("kicking a co-host ends their role, so their slot frees up", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    await call("POST", `/api/host/people/${emma.seatId}/kick`, null);
    expect(app.cohosts.view(0)).toEqual([]);
  });

  test("appointing someone who has left is refused", async () => {
    expect((await call("POST", "/api/host/cohosts/nobody", null)).status).toBe(404);
  });
});

describe("polls", () => {
  const poll = { question: "Next hour?", options: ["90s", "Bollywood"], minutes: 5 };

  async function asGuest(method: string, path: string, session: Session, body?: unknown): Promise<Response> {
    const url = `http://192.168.1.50:3000${path}`;
    const request = new Request(url, {
      method,
      headers: { Host: new URL(url).host, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const response = await guestRoutes({ request, pathname: path, ip: session.ip, seatToken: undefined, session, app });
    if (!response) throw new Error(`No guest route answered ${method} ${path}`);
    return response;
  }

  async function hostStarts(): Promise<string> {
    const response = await call("POST", "/api/host/poll", null, poll);
    expect(response.status).toBe(201);
    return ((await response.json()) as { poll: { id: string } }).poll.id;
  }

  test("the host starts a poll, which also goes into chat", async () => {
    const id = await hostStarts();
    expect(app.polls.open?.id).toBe(id);
    expect(app.chat.messages.at(-1)).toMatchObject({ kind: "poll", pollId: id, text: "Next hour?" });
  });

  test("guests can't start a poll unless the host allows it, but co-hosts can", async () => {
    expect((await asGuest("POST", "/api/poll", emma, poll)).status).toBe(403);
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await asGuest("POST", "/api/poll", emma, poll)).status).toBe(201);
  });

  test("with guest polls on, any guest can start one", async () => {
    app.setSetting("guestPolls", true);
    expect((await asGuest("POST", "/api/poll", jack, poll)).status).toBe(201);
    expect((await asGuest("POST", "/api/poll", emma, poll)).status).toBe(409);
  });

  test("refuses a badly formed poll", async () => {
    expect((await call("POST", "/api/host/poll", null, { ...poll, options: ["Only one"] })).status).toBe(400);
    expect((await call("POST", "/api/host/poll", null, { ...poll, minutes: 3 })).status).toBe(400);
    expect((await call("POST", "/api/host/poll", null, { question: "Next?" })).status).toBe(400);
  });

  test("a question takes one answer each, and its reply never carries the answer early", async () => {
    const response = await call("POST", "/api/host/poll", null, { ...poll, answer: { option: 1, explanation: "Because." } });
    expect(response.status).toBe(201);
    const { poll: created } = (await response.json()) as { poll: { id: string; answer: unknown } };
    expect(created.answer).toBeNull();
    expect((await asGuest("POST", `/api/poll/${created.id}/vote`, emma, { option: 0 })).status).toBe(204);
    const again = await asGuest("POST", `/api/poll/${created.id}/vote`, emma, { option: 1 });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ reason: "already-answered" });
    expect((await call("POST", `/api/host/poll/${created.id}/vote`, null, { option: 1 })).status).toBe(409);
  });

  test("refuses a question without a usable answer", async () => {
    for (const answer of ["1", { option: "1" }, { option: 2 }, { option: 0, explanation: 5 }]) {
      expect((await call("POST", "/api/host/poll", null, { ...poll, answer })).status).toBe(400);
    }
  });

  test("guests and the host vote and change their votes", async () => {
    const id = await hostStarts();
    expect((await asGuest("POST", `/api/poll/${id}/vote`, emma, { option: 0 })).status).toBe(204);
    expect((await asGuest("POST", `/api/poll/${id}/vote`, emma, { option: 1 })).status).toBe(204);
    expect((await call("POST", `/api/host/poll/${id}/vote`, null, { option: 1 })).status).toBe(204);
    expect(app.polls.open?.options.map((option) => option.votes)).toEqual([0, 2]);
    expect((await asGuest("POST", `/api/poll/${id}/vote`, emma, { option: 5 })).status).toBe(409);
  });

  test("the host or a co-host closes a poll and the result goes into chat; a guest can't", async () => {
    const id = await hostStarts();
    await asGuest("POST", `/api/poll/${id}/vote`, jack, { option: 1 });
    expect((await call("POST", `/api/host/poll/${id}/close`, jack)).status).toBe(403);
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", `/api/host/poll/${id}/close`, emma)).status).toBe(204);
    expect(app.chat.messages.at(-1)).toMatchObject({ kind: "poll-result", pollId: id, text: "Poll closed: Bollywood won (1 vote)." });
    expect((await call("POST", `/api/host/poll/${id}/close`, null)).status).toBe(409);
    expect((await asGuest("POST", `/api/poll/${id}/vote`, jack, { option: 0 })).status).toBe(409);
  });

  test("a co-host starts and votes from their own chat, not as the host", async () => {
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await call("POST", "/api/host/poll", emma, poll)).status).toBe(403);
    const id = await hostStarts();
    expect((await call("POST", `/api/host/poll/${id}/vote`, emma, { option: 0 })).status).toBe(403);
  });
});

describe("people made hosts", () => {
  // A browser on the LAN joining or coming back, with whatever cookies it holds.
  async function join(path: string, ip: string, { code, cookie }: { code?: string; cookie?: string }) {
    const url = `http://192.168.1.10:3000${path}`;
    const request = new Request(url, { method: "POST", headers: cookie ? { Cookie: cookie } : {}, body: code ? JSON.stringify({ code, name: "" }) : undefined });
    const response = await joinRoutes({ request, pathname: path, ip, seatToken: undefined, session: null, app });
    expect(response?.status).toBe(200);
    const cookies = response!.headers.getSetCookie().map((value) => value.split(";")[0]!);
    const token = cookies.find((value) => value.startsWith("jt_seat="))!.slice("jt_seat=".length);
    return { cookie: cookies.join("; "), session: app.sessions.findByToken(token)! };
  }

  async function joinWithNewInvite(name: string, ip: string) {
    const created = app.sessions.createInvite(name);
    if (!created.ok) throw new Error(`Couldn't invite ${name}`);
    return { code: created.invite.code, ...(await join("/api/join", ip, { code: created.invite.code })) };
  }

  const makeHost = (person: Session, by: Session | null = null) => call("POST", `/api/host/hosts/${person.seatId}`, by);
  const seesInvites = async (person: Session) => (await call("GET", "/api/host/invites", person)).status === 200;

  test("a host has the host's powers, including those co-hosts don't get", async () => {
    expect(await seesInvites(emma)).toBe(false);
    expect((await makeHost(emma)).status).toBe(204);
    expect(app.roomState().hosts).toEqual([emma.seatId]);
    expect(await seesInvites(emma)).toBe(true);
    expect((await makeHost(jack, emma)).status).toBe(204);
    expect(await seesInvites(jack)).toBe(true);
  });

  test("removing one host leaves the others alone", async () => {
    await makeHost(emma);
    await makeHost(jack);
    expect((await call("DELETE", `/api/host/hosts/${emma.seatId}`, null)).status).toBe(204);
    expect(await seesInvites(emma)).toBe(false);
    expect(await seesInvites(jack)).toBe(true);
  });

  test("a co-host can't make or remove hosts, or kick one", async () => {
    await call("POST", `/api/host/cohosts/${jack.seatId}`, null);
    expect((await makeHost(jack, jack)).status).toBe(403);
    await makeHost(emma);
    expect((await call("DELETE", `/api/host/hosts/${emma.seatId}`, jack)).status).toBe(403);
    expect((await call("POST", `/api/host/people/${emma.seatId}/kick`, jack)).status).toBe(403);
  });

  test("someone who has left can't be made a host, and kicking a host ends it", async () => {
    await makeHost(emma);
    await call("POST", `/api/host/people/${emma.seatId}/kick`, null);
    expect(app.hosts.seats()).toEqual([]);
    expect((await makeHost(emma)).status).toBe(404);
  });

  test("the same browser coming back is still a host", async () => {
    const olivia = await joinWithNewInvite("Olivia", "192.168.1.60");
    await makeHost(olivia.session);
    const back = await join("/api/rejoin", "192.168.1.77", { cookie: olivia.cookie });
    expect(back.session.seatId).toBe(olivia.session.seatId);
    expect(await seesInvites(back.session)).toBe(true);
  });

  test("another browser that takes the seat with the invite's code isn't a host", async () => {
    const olivia = await joinWithNewInvite("Olivia", "192.168.1.60");
    await makeHost(olivia.session);
    const other = await join("/api/join", "192.168.1.61", { code: olivia.code });
    expect(other.session.seatId).toBe(olivia.session.seatId);
    expect(await seesInvites(other.session)).toBe(false);
    expect(app.roomState().hosts).toEqual([]);
  });

  test("a browser that had the seat before the host was made one can't come back as a host", async () => {
    const earlier = await joinWithNewInvite("Olivia", "192.168.1.60");
    const olivia = await join("/api/join", "192.168.1.61", { code: earlier.code });
    await makeHost(olivia.session);
    const back = await join("/api/rejoin", "192.168.1.60", { cookie: earlier.cookie });
    expect(back.session.seatId).toBe(olivia.session.seatId);
    expect(await seesInvites(back.session)).toBe(false);
    expect(app.roomState().hosts).toEqual([]);
  });

  test("another browser that takes the seat by having its address isn't a host", async () => {
    const olivia = await joinWithNewInvite("Olivia", "192.168.1.60");
    await makeHost(olivia.session);
    const other = await join("/api/join", "192.168.1.60", { code: app.sessions.accessCode });
    expect(other.session.seatId).toBe(olivia.session.seatId);
    expect(await seesInvites(other.session)).toBe(false);
    expect(app.roomState().hosts).toEqual([]);
  });

  test("an open deck is closed once someone else has the seat's address", async () => {
    const olivia = await joinWithNewInvite("Olivia", "192.168.1.60");
    await makeHost(olivia.session);
    const deck = { seatId: olivia.session.seatId, tokenHash: olivia.session.tokenHash };
    let isClosed = false;
    const socket = { data: { role: "remote-deck", ...deck }, send: () => {}, close: () => (isClosed = true) };
    app.sockets.attachRemoteDeck(socket as never, { accessCode: "", joinUrls: [] }, app.roomState(), []);
    expect(app.isHostDeck(deck)).toBe(true);

    await joinWithNewInvite("Noah", "192.168.1.60");
    expect(isClosed).toBe(true);
    expect(app.isHostDeck(deck)).toBe(false);
    expect(app.sockets.remoteDeckSeats().size).toBe(0);
  });

  test("a playlist adds nothing for a host or guest removed while YouTube is answering", async () => {
    const songs = [{ videoId: "djV11Xbc914", title: "Take On Me", channel: "a-ha", embeddable: true }];
    const link = "https://www.youtube.com/playlist?list=PLCD0445C57F2B7F41";
    const answerAfter = (change: () => Promise<unknown>) => {
      app.playlists.read = async () => {
        await change();
        return { ok: true, playlist: { title: "Party", videos: songs } };
      };
    };

    await makeHost(emma);
    answerAfter(() => call("DELETE", `/api/host/hosts/${emma.seatId}`, null));
    expect((await call("POST", "/api/host/queue/playlist", emma, { link })).status).toBe(409);

    // Out of their seat, with the host record not cleared yet.
    await makeHost(emma);
    answerAfter(async () => app.sessions.kick(emma.seatId));
    expect((await call("POST", "/api/host/queue/playlist", emma, { link })).status).toBe(409);

    const addAsGuest = async (session: Session) => {
      const request = new Request("http://192.168.1.51:3000/api/queue/playlist", { method: "POST", body: JSON.stringify({ link }) });
      return (await guestRoutes({ request, pathname: "/api/queue/playlist", ip: session.ip, seatToken: undefined, session, app }))?.status;
    };
    answerAfter(() => call("POST", `/api/host/people/${jack.seatId}/kick`, null));
    expect(await addAsGuest(jack)).toBe(409);

    // The seat still exists, but another device holds it now.
    const olivia = await joinWithNewInvite("Olivia", "192.168.1.60");
    answerAfter(() => join("/api/join", "192.168.1.61", { code: olivia.code }));
    expect(await addAsGuest(olivia.session)).toBe(409);
    expect(app.queue.tracks).toHaveLength(0);
  });

  test("hosts last through a restart", async () => {
    await makeHost(emma);
    app.saver.flush();
    app = new App({ youtubeApiKey: null, onNewSession: () => {}, onNetworkChange: () => {} });
    expect(await seesInvites(emma)).toBe(true);
  });

  test("a new session ends it for everyone except whoever started it", async () => {
    const olivia = await joinWithNewInvite("Olivia", "192.168.1.60");
    await makeHost(olivia.session);
    await makeHost(emma);
    await call("POST", "/api/host/new-session", olivia.session);
    expect(app.hosts.seats()).toEqual([olivia.session.seatId]);
    const back = await join("/api/rejoin", "192.168.1.60", { cookie: olivia.cookie });
    expect(await seesInvites(back.session)).toBe(true);
    app.startNewSession();
    expect(app.hosts.seats()).toEqual([]);
  });
});

describe("banter about the host", () => {
  const banterLines = () => app.chat.messages.filter((message) => message.kind === "banter").length;
  const moveUp = async (session: Session | null) => {
    app.queue.clear();
    for (const [videoId, addedBy] of [["dQw4w9WgXcQ", { seatId: emma.seatId, name: "Emma" }], ["kJQP7kiw5Fk", { seatId: "host", name: "Host" }]] as const) {
      app.queue.add({ videoId, title: videoId, channel: "", embeddable: true }, addedBy);
    }
    const mine = app.queue.tracks.find((track) => track.addedBy.seatId === "host")!;
    return call("POST", `/api/host/queue/${mine.id}/move`, session, { direction: "up" });
  };

  test("moving their own song up gets the host teased, unless it's off or a co-host did it", async () => {
    app.onlineGuestCount = () => 1;
    app.settings.banter = false;
    expect((await moveUp(null)).status).toBe(204);
    expect(banterLines()).toBe(0);

    app.settings.banter = true;
    app.banter.clear();
    await call("POST", `/api/host/cohosts/${emma.seatId}`, null);
    expect((await moveUp(emma)).status).toBe(204);
    expect(banterLines()).toBe(0);
    expect((await moveUp(null)).status).toBe(204);
    expect(banterLines()).toBe(1);
  });
});

describe("banter about someone's own song", () => {
  const lines = () => app.chat.messages.filter((message) => message.kind === "banter").map((message) => message.name);
  const guestCall = async (path: string, session: Session, body?: unknown) => {
    const { guestRoutes } = await import("./guest");
    const request = new Request(`http://192.168.1.50:3000${path}`, { method: "POST", body: body ? JSON.stringify(body) : undefined });
    return (await guestRoutes({ request, pathname: path, ip: session.ip, seatToken: undefined, session, app }))!;
  };

  beforeEach(() => {
    app.onlineGuestCount = () => 2;
    app.queue.add({ videoId: "dQw4w9WgXcQ", title: "Song", channel: "", embeddable: true }, { seatId: emma.seatId, name: "Emma" });
    app.playback.startIfIdle();
  });

  test("only its owner is teased for loving it", async () => {
    expect((await guestCall("/api/react", jack, { reaction: "love" })).status).toBe(204);
    expect(lines()).toEqual([]);
    expect((await guestCall("/api/react", emma, { reaction: "love" })).status).toBe(204);
    expect(lines()).toEqual(["Emma"]);
  });

  test("a vote to skip teases the voter, and a second one right after stays quiet", async () => {
    await guestCall("/api/skip-vote", jack);
    expect(lines()).toEqual(["Jack"]);
    await guestCall("/api/skip-vote", emma);
    expect(lines()).toEqual(["Jack"]);
  });

  test("someone busy yesterday and quiet today is teased as a song ends, once", async () => {
    const day = new Date();
    day.setHours(12, 0, 0, 0);
    const at = (days: number, hour: number) => setSystemTime(new Date(day.getTime() + (days * 24 + hour - 12) * 3_600_000));
    app.sockets.onlineSeatIds = () => new Set([jack.seatId]);
    const songs = ["kJQP7kiw5Fk", "fJ9rUzIMcZQ", "JGwWNGJdvx8"];
    const songEnds = () => {
      app.queue.add({ videoId: songs.pop()!, title: "Next", channel: "", embeddable: true }, { seatId: "host", name: "Host" });
      app.playback.finish(app.playback.current!.track.id);
    };
    try {
      at(-1, 10);
      for (let n = 0; n < 20; n++) app.activity.did("Jack");
      at(0, 12);
      songEnds();
      expect(lines()).toEqual([]);
      at(0, 14);
      songEnds();
      expect(lines()).toEqual(["Jack"]);
      at(0, 15);
      songEnds();
      expect(lines()).toEqual(["Jack"]);
    } finally {
      setSystemTime();
    }
  });

  test("a guest who didn't get a line sends it to the host, who retires it, keeps it or brings it back", async () => {
    await guestCall("/api/react", emma, { reaction: "love" });
    const { id, line } = app.chat.messages.find(({ kind }) => kind === "banter")!;
    const isRetired = () => app.chat.messages.find((message) => message.id === id)!.isRetired ?? false;
    const decide = async (decision: string, session: Session | null = null) => (await call("POST", "/api/host/banter", session, { line, decision })).status;
    const review = async () => (await call("GET", "/api/host/banter", null)).json() as Promise<{ reported: { line: string; example: string; people: number }[]; retired: { line: string }[] }>;

    for (const session of [jack, jack, emma]) expect((await guestCall(`/api/banter/${id}/report`, session)).status).toBe(204);
    expect((await guestCall("/api/banter/nothing/report", jack)).status).toBe(404);
    expect([isRetired(), app.roomState().banterReview]).toEqual([false, { reports: [2], retired: 0 }]);
    expect((await review()).reported).toMatchObject([{ line: line!, people: 2 }]);
    expect((await review()).reported[0]!.example).toMatch(/someone/i);

    expect(await decide("retire", jack)).toBe(403);
    expect([await decide("keep"), isRetired(), (await review()).reported]).toEqual([204, false, []]);
    expect(await decide("keep")).toBe(404);
    expect([await decide("retire"), isRetired(), (await review()).retired.map((entry) => entry.line)]).toEqual([204, true, [line!]]);
    expect([await decide("bring-back"), isRetired()]).toEqual([204, false]);
    expect(await decide("explode")).toBe(400);
  });

  test("a line the host didn't get is retired straight away", async () => {
    await guestCall("/api/react", emma, { reaction: "love" });
    const { id, line } = app.chat.messages.find(({ kind }) => kind === "banter")!;
    expect((await call("POST", `/api/host/banter/${id}/retire`, jack)).status).toBe(403);
    expect((await call("POST", `/api/host/banter/${id}/retire`, null)).status).toBe(204);
    expect(app.banter.retired).toEqual([line!]);
  });

  test("taking part is counted, a refused request isn't", async () => {
    await guestCall("/api/react", jack, { reaction: "love" });
    await guestCall("/api/react", jack, { reaction: "nonsense" });
    const [today] = app.activity.toSnapshot();
    expect(Object.values(today!.people).flatMap(({ hours }) => hours).reduce((sum, count) => sum + count, 0)).toBe(1);
  });

  test("the vote that removes a song gets one line, about the song's owner", async () => {
    app.sockets.onlineSeatIds = () => new Set([emma.seatId, jack.seatId]);
    await guestCall("/api/skip-vote", jack);
    app.banter.clear();
    await guestCall("/api/skip-vote", jack);
    await guestCall("/api/skip-vote", emma);
    expect(app.playback.current).toBeNull();
    expect(lines()).toEqual(["Jack", "Jack", "Emma"]);
  });
});
