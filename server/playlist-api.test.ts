import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlaylistOutcome } from "./playlist";
import { describeAdded } from "./playlist-api";
import { HOST_IDENTITY } from "./queue-api";

// The App saves to JT_DATA_DIR, so each run gets a throwaway folder before the App is loaded.
const dataDir = mkdtempSync(join(tmpdir(), "jt-playlist-api-"));
process.env.JT_DATA_DIR = dataDir;
const { App } = await import("./app");
const { handleAddPlaylist, handlePreviewPlaylist } = await import("./playlist-api");

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

const jack = { seatId: "jack", name: "Jack" };
const LINK = "https://www.youtube.com/playlist?list=PLCD0445C57F2B7F41";
const video = (n: number) => ({ videoId: `v${String(n).padStart(10, "0")}`, title: `Song ${n}`, channel: "A", embeddable: true });
const videos = (count: number) => Array.from({ length: count }, (_, n) => video(n));

let app: InstanceType<typeof App>;
let emma: { seatId: string; name: string };

function seat(name: string): typeof emma {
  const invite = app.sessions.createInvite(name);
  if (!invite.ok) throw new Error(`Couldn't invite ${name}`);
  const joined = app.sessions.join(invite.invite.code, "", "192.168.1.50");
  if (!joined.ok) throw new Error(`Couldn't seat ${name}`);
  return { seatId: joined.session.seatId, name };
}

function playlistHolds(count: number): void {
  app.playlists.read = async (): Promise<PlaylistOutcome> => ({ ok: true, playlist: { title: "Party", videos: videos(count) } });
}

async function add(person: typeof emma): Promise<{ status: number; body: any }> {
  const request = new Request("http://localhost/api/queue/playlist", { method: "POST", body: JSON.stringify({ link: LINK }) });
  const response = await handleAddPlaylist(request, person, app);
  return { status: response.status, body: await response.json() };
}

async function preview(link: string): Promise<any> {
  return (await handlePreviewPlaylist(new Request(`http://localhost/api/playlist?link=${encodeURIComponent(link)}`), emma, app)).json();
}

const queuedBy = (seatId: string) => app.queue.tracks.filter((track) => track.addedBy.seatId === seatId).map((track) => track.title);

beforeEach(() => {
  app = new App({ youtubeApiKey: null, onNewSession: () => {}, onNetworkChange: () => {} });
  app.startNewSession();
  emma = seat("Emma");
});

describe("adding a playlist", () => {
  for (const who of ["Emma", "Host"]) {
    test(`fills ${who}'s places in Up next, in order, and saves the rest`, async () => {
      const person = who === "Host" ? HOST_IDENTITY : emma;
      playlistHolds(10);
      const { status, body } = await add(person);
      expect(status).toBe(201);
      expect(body).toMatchObject({ added: 10, saved: 6, repeated: 0, leftOut: 0 });
      expect(queuedBy(person.seatId)).toEqual(["Song 0", "Song 1", "Song 2", "Song 3"]);
      expect(app.saved.listFor(person.seatId).map((track) => track.title)).toEqual(["Song 4", "Song 5", "Song 6", "Song 7", "Song 8", "Song 9"]);
    });
  }

  test("skips songs someone already queued, even once the rest are being saved", async () => {
    app.queue.add(video(0), jack);
    app.queue.add(video(7), jack);
    playlistHolds(8);
    expect((await add(emma)).body).toMatchObject({ added: 6, saved: 2, repeated: 2 });
    expect(app.saved.listFor(emma.seatId).map((track) => track.title)).toEqual(["Song 5", "Song 6"]);
  });

  test("leaves out what doesn't fit, and says so", async () => {
    playlistHolds(100);
    const { body } = await add(emma);
    expect(body).toMatchObject({ added: 54, saved: 50, leftOut: 46 });
    expect(body.message).toContain("46 songs didn't fit");
  });

  test("adding it again says nothing was new, or that the lists are full", async () => {
    playlistHolds(3);
    await add(emma);
    expect(await add(emma)).toMatchObject({ status: 409, body: { error: expect.stringContaining("already") } });
    playlistHolds(100);
    await add(emma);
    expect(await add(emma)).toMatchObject({ status: 409, body: { error: expect.stringContaining("full") } });
  });

  test("adds nothing for someone removed, or after a new session, while YouTube was answering", async () => {
    const cases = [
      { person: emma, change: () => app.sessions.kick(emma.seatId) },
      { person: HOST_IDENTITY, change: () => app.startNewSession() },
    ];
    for (const { person, change } of cases) {
      app.playlists.read = async (): Promise<PlaylistOutcome> => {
        change();
        return { ok: true, playlist: { title: "Party", videos: videos(5) } };
      };
      expect((await add(person)).status).toBe(409);
      expect(app.queue.tracks).toHaveLength(0);
    }
  });

  test("a playlist already read doesn't count as another search", async () => {
    playlistHolds(3);
    while (app.searchLimiter.allow(emma.seatId));
    expect((await add(emma)).status).toBe(429);
    app.playlists.isCached = () => true;
    expect((await add(emma)).status).toBe(201);
  });

  test("passes on why a playlist can't be read", async () => {
    app.playlists.read = async () => ({ ok: false, reason: "not-found" });
    expect((await add(emma)).status).toBe(404);
  });
});

describe("previewing a playlist", () => {
  test("says how many songs there are and how many fit, without adding any", async () => {
    playlistHolds(100);
    expect(await preview(LINK)).toEqual({ title: "Party", count: 100, unowned: 100, fits: 54, coverId: video(0).videoId, song: null });
    expect(app.queue.tracks).toHaveLength(0);
  });

  test("counts only songs that aren't in there yet", async () => {
    playlistHolds(50);
    await add(emma);
    expect(await preview(LINK)).toMatchObject({ count: 50, unowned: 0, fits: 0 });
    playlistHolds(52);
    expect(await preview(LINK)).toMatchObject({ unowned: 2, fits: 2 });
  });

  test("picks out the song a link points at", async () => {
    playlistHolds(5);
    const { song } = await preview(`https://www.youtube.com/watch?v=${video(2).videoId}&list=PLCD0445C57F2B7F41`);
    expect(song.title).toBe("Song 2");
  });
});

describe("describeAdded", () => {
  test("mentions only what happened", () => {
    expect(describeAdded("Party", { added: 1, saved: 0, repeated: 0, leftOut: 0 })).toBe("Added 1 song from “Party”.");
    expect(describeAdded("Party", { added: 6, saved: 2, repeated: 1, leftOut: 0 })).toBe(
      "Added 6 songs from “Party”. Up next takes 4 of yours at a time; the rest wait in Saved for later. Skipped 1 song already in there.",
    );
  });
});
