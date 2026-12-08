import { describe, expect, test } from "bun:test";
import { MAX_RESULTS, normalizeQuery, parseApiResponse, parseResultsPage, SearchLimiter, SongSearch } from "./search";

const video = (id: string, title: string, length: string | null = "3:30") => ({
  videoRenderer: {
    videoId: id,
    title: { runs: [{ text: title }] },
    ownerText: { runs: [{ text: "Artist" }] },
    ...(length ? { lengthText: { simpleText: length } } : {}),
  },
});

const page = (items: unknown[]) =>
  `<script>var ytInitialData = ${JSON.stringify({ contents: { sections: [{ items }] } })};</script>`;

describe("parseResultsPage", () => {
  test("keeps plain videos, skips live streams and other entries", () => {
    const html = page([
      video("aaaaaaaaaaa", "Song One"),
      { channelRenderer: { title: "A channel" } },
      video("bbbbbbbbbbb", "Live now", null),
      video("ccccccccccc", "Song Two", "4:24"),
    ]);
    expect(parseResultsPage(html)).toEqual([
      { videoId: "aaaaaaaaaaa", title: "Song One", channel: "Artist", duration: "3:30" },
      { videoId: "ccccccccccc", title: "Song Two", channel: "Artist", duration: "4:24" },
    ]);
  });

  test(`stops at ${MAX_RESULTS} results`, () => {
    const items = Array.from({ length: 12 }, (_, i) => video(`v${String(i).padStart(10, "0")}`, `Song ${i}`));
    expect(parseResultsPage(page(items))).toHaveLength(MAX_RESULTS);
  });

  test("returns null when the page has no readable data", () => {
    expect(parseResultsPage("<html>consent</html>")).toBeNull();
    expect(parseResultsPage("<script>var ytInitialData = {broken};</script>")).toBeNull();
  });
});

describe("parseApiResponse", () => {
  test("decodes titles and skips live broadcasts", () => {
    expect(
      parseApiResponse({
        items: [
          { id: { videoId: "aaaaaaaaaaa" }, snippet: { title: "Rock &amp; Roll &#39;Live&#39;", channelTitle: "A&amp;B" } },
          { id: { videoId: "bbbbbbbbbbb" }, snippet: { title: "Stream", liveBroadcastContent: "live" } },
          { id: {}, snippet: { title: "No id" } },
        ],
      }),
    ).toEqual([{ videoId: "aaaaaaaaaaa", title: "Rock & Roll 'Live'", channel: "A&B", duration: null }]);
  });
});

describe("SongSearch", () => {
  test("caches identical searches, ignoring case and spacing", async () => {
    let calls = 0;
    const search = new SongSearch({
      fetchImpl: (async () => {
        calls++;
        return new Response(page([video("aaaaaaaaaaa", "Song")]));
      }) as unknown as typeof fetch,
    });
    await search.search("Shape of You");
    const second = await search.search("  shape   of you ");
    expect(calls).toBe(1);
    expect(second).toMatchObject({ ok: true, results: [{ videoId: "aaaaaaaaaaa" }] });
  });

  test("tries the results page again when it comes back empty, and doesn't cache the empty one", async () => {
    let calls = 0;
    const search = new SongSearch({
      fetchImpl: (async () => {
        calls++;
        return new Response(page(calls === 1 ? [] : [video("bbbbbbbbbbb", "Song")]));
      }) as unknown as typeof fetch,
    });
    expect(await search.search("song")).toMatchObject({ ok: true, results: [{ videoId: "bbbbbbbbbbb" }] });
    expect(calls).toBe(2);
  });

  test("answers no results when the page is empty twice, without caching", async () => {
    let calls = 0;
    const search = new SongSearch({
      fetchImpl: (async () => {
        calls++;
        return new Response(page([]));
      }) as unknown as typeof fetch,
    });
    expect(await search.search("zzqx nothing")).toEqual({ ok: true, results: [] });
    await search.search("zzqx nothing");
    expect(calls).toBe(4);
  });

  test("reports unavailable on network failure or an unreadable page, and doesn't cache it", async () => {
    let calls = 0;
    const search = new SongSearch({
      fetchImpl: (async () => {
        calls++;
        return new Response("<html>Before you continue</html>");
      }) as unknown as typeof fetch,
    });
    expect(await search.search("song")).toEqual({ ok: false, reason: "unavailable" });
    await search.search("song");
    expect(calls).toBe(2);
    const offline = new SongSearch({ fetchImpl: (async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch });
    expect(await offline.search("song")).toEqual({ ok: false, reason: "unavailable" });
  });

  test("uses the Data API when a key is set, sending the query encoded", async () => {
    let requested = "";
    const search = new SongSearch({
      apiKey: "KEY",
      fetchImpl: (async (url: string) => {
        requested = String(url);
        return Response.json({ items: [] });
      }) as unknown as typeof fetch,
    });
    expect(search.source).toBe("api");
    await search.search("a&b song");
    expect(requested).toContain("googleapis.com/youtube/v3/search");
    expect(requested).toContain("q=a%26b+song");
  });

  test("an empty search returns nothing without asking YouTube", async () => {
    const search = new SongSearch({ fetchImpl: (async () => { throw new Error("should not fetch"); }) as unknown as typeof fetch });
    expect(await search.search("   ")).toEqual({ ok: true, results: [] });
  });

  test("normalizeQuery trims, collapses spaces and caps the length", () => {
    expect(normalizeQuery("  a   b ")).toBe("a b");
    expect(normalizeQuery("x".repeat(300))).toHaveLength(100);
  });
});

describe("SearchLimiter", () => {
  test("allows a set number per minute per person", () => {
    let now = 0;
    const limiter = new SearchLimiter(2, () => now);
    expect([limiter.allow("sita"), limiter.allow("sita"), limiter.allow("sita")]).toEqual([true, true, false]);
    expect(limiter.allow("ravi")).toBe(true);
    now += 60_000;
    expect(limiter.allow("sita")).toBe(true);
  });
});
