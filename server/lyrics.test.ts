import { describe, expect, test } from "bun:test";
import { LyricsFinder, parseLrc, pickLyrics, searchTerms } from "./lyrics";

const LRC = "[00:01.50] First line\n[00:04.00] Second line\n[00:07.25][00:20.00] Chorus\n[00:09.00]\nnot a timed line";

function result(id: number, duration: number, lyrics: { synced?: string; plain?: string } = {}) {
  return { id, duration, syncedLyrics: lyrics.synced ?? null, plainLyrics: lyrics.plain ?? null };
}

// A fake LRCLIB: answers by which kind of search was asked, and records every request.
function fakeLrclib(answers: { exact: unknown[]; loose: unknown[] }) {
  const requests: string[] = [];
  const fetchImpl = (async (url: string) => {
    requests.push(url);
    const loose = new URL(url).searchParams.has("q");
    return Response.json(loose ? answers.loose : answers.exact);
  }) as unknown as typeof fetch;
  return { fetchImpl, requests };
}

describe("searchTerms", () => {
  test("splits artist and track and drops upload labels and featured artists", () => {
    expect(searchTerms("Justin Bieber - Beauty And A Beat (Official Music Video) ft. Nicki Minaj", "JustinBieberVEVO")).toEqual({
      artist: "Justin Bieber",
      track: "Beauty And A Beat",
      query: "Justin Bieber Beauty And A Beat",
    });
  });

  test("handles a dash without a space before it", () => {
    expect(searchTerms("Bimbaakash- Najeek [Lyrical Video]", "Bartika Eam Rai").query).toBe("Bimbaakash Najeek");
  });

  test("falls back to the channel as the artist, and ignores what follows a bar", () => {
    expect(searchTerms("Daddy Cool (KING Version) | Shah Rukh Khan", "T-Series")).toEqual({
      artist: "T-Series",
      track: "Daddy Cool",
      query: "Daddy Cool",
    });
    expect(searchTerms("Roar", "KatyPerryVEVO").artist).toBe("KatyPerry");
  });
});

describe("parseLrc", () => {
  test("reads timed lines in order, repeating a line with several timestamps", () => {
    expect(parseLrc(LRC)).toEqual([
      { at: 1.5, text: "First line" },
      { at: 4, text: "Second line" },
      { at: 7.25, text: "Chorus" },
      { at: 9, text: "" },
      { at: 20, text: "Chorus" },
    ]);
  });
});

describe("pickLyrics", () => {
  test("uses synced lyrics when the lengths match within two seconds", () => {
    expect(pickLyrics([result(1, 200, { synced: LRC })], 201.5)?.kind).toBe("synced");
  });

  test("falls back to plain lyrics for the same song in a different edit", () => {
    expect(pickLyrics([result(1, 212, { synced: LRC, plain: "One\nTwo" })], 200)).toEqual({ kind: "plain", lines: ["One", "Two"] });
  });

  test("shows nothing when the lengths are far apart: probably another song", () => {
    expect(pickLyrics([result(1, 200, { synced: LRC, plain: "One" })], 105)).toBeNull();
  });

  test("picks the closest synced match", () => {
    const picked = pickLyrics([result(1, 150, { synced: "[00:01.00] far" }), result(2, 166, { synced: "[00:01.00] near" })], 167);
    expect(picked).toEqual({ kind: "synced", lines: [{ at: 1, text: "near" }] });
  });
});

describe("LyricsFinder", () => {
  const song = { videoId: "vid00000001", title: "Harry Styles - As It Was (Official Video)", channel: "HarryStylesVEVO", durationSeconds: 166 };

  test("stops after the exact search when it finds synced lyrics", async () => {
    const { fetchImpl, requests } = fakeLrclib({ exact: [result(1, 167, { synced: LRC })], loose: [] });
    expect((await new LyricsFinder({ fetchImpl }).find(song))?.kind).toBe("synced");
    expect(requests).toHaveLength(1);
    expect(new URL(requests[0]!).searchParams.get("artist_name")).toBe("Harry Styles");
  });

  test("tries the loose search when the exact one finds nothing", async () => {
    const { fetchImpl, requests } = fakeLrclib({ exact: [], loose: [result(2, 166, { synced: LRC })] });
    expect((await new LyricsFinder({ fetchImpl }).find(song))?.kind).toBe("synced");
    expect(new URL(requests[1]!).searchParams.get("q")).toBe("Harry Styles As It Was");
  });

  test("remembers each video, lyrics or not", async () => {
    const { fetchImpl, requests } = fakeLrclib({ exact: [], loose: [] });
    const finder = new LyricsFinder({ fetchImpl });
    expect(await finder.find(song)).toBeNull();
    expect(await finder.find(song)).toBeNull();
    expect(requests).toHaveLength(2);
  });

  test("a failed lookup means no lyrics, and is tried again next time", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const finder = new LyricsFinder({ fetchImpl });
    expect(await finder.find(song)).toBeNull();
    await finder.find(song);
    expect(calls).toBe(2);
  });

  test("ignores malformed answers", async () => {
    const { fetchImpl } = fakeLrclib({ exact: [{ nope: true }, "x"] as unknown[], loose: [] });
    expect(await new LyricsFinder({ fetchImpl }).find(song)).toBeNull();
  });
});
