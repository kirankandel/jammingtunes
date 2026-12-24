import { describe, expect, test } from "bun:test";
import { MAX_PLAYLIST_SONGS, parseMixPage, parsePlaylistApiItems, parsePlaylistId, parsePlaylistPage, PlaylistReader } from "./playlist";

const lockup = (id: string, title: string, channel: string, type = "LOCKUP_CONTENT_TYPE_VIDEO") => ({
  lockupViewModel: {
    contentId: id,
    contentType: type,
    metadata: {
      lockupMetadataViewModel: {
        title: { content: title },
        metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: channel } }] }] } },
      },
    },
  },
});

// Laid out like the real page: the song list comes before the playlist's metadata.
const playlistPage = (title: string | null, items: unknown[]) =>
  `<script>var ytInitialData = ${JSON.stringify({
    contents: { list: items },
    metadata: title === null ? {} : { playlistMetadataRenderer: { title } },
  })};</script>`;

const mixPage = (title: string, videos: unknown[]) =>
  `<script>var ytInitialData = ${JSON.stringify({
    contents: { twoColumnWatchNextResults: { playlist: { playlist: { title, contents: videos.map((video) => ({ playlistPanelVideoRenderer: video })) } } } },
  })};</script>`;

describe("parsePlaylistId", () => {
  test("reads playlist and watch links, and bare ids", () => {
    expect(parsePlaylistId("https://www.youtube.com/playlist?list=PLmXxqSJJq-yXrCPGIT2gn8b34JjOrl4Xf")).toBe("PLmXxqSJJq-yXrCPGIT2gn8b34JjOrl4Xf");
    expect(parsePlaylistId("youtube.com/watch?v=djV11Xbc914&list=PLCD0445C57F2B7F41")).toBe("PLCD0445C57F2B7F41");
    expect(parsePlaylistId("music.youtube.com/playlist?list=PLCD0445C57F2B7F41")).toBe("PLCD0445C57F2B7F41");
    expect(parsePlaylistId("PLCD0445C57F2B7F41")).toBe("PLCD0445C57F2B7F41");
  });

  test("refuses links that aren't YouTube playlists", () => {
    expect(parsePlaylistId("https://www.youtube.com/watch?v=djV11Xbc914")).toBeNull();
    expect(parsePlaylistId("https://evil.example/playlist?list=PLCD0445C57F2B7F41")).toBeNull();
    expect(parsePlaylistId("hello")).toBeNull();
  });
});

describe("parsePlaylistPage", () => {
  test("reads the title and the videos in order, skipping anything that isn't a video", () => {
    const html = playlistPage("80s Hits", [
      lockup("djV11Xbc914", "a-ha - Take On Me", "a-ha"),
      lockup("PLCD0445C57F", "A playlist", "x", "LOCKUP_CONTENT_TYPE_PLAYLIST"),
      lockup("Zi_XLOBDo_Y", "Billie Jean", "Michael Jackson"),
    ]);
    expect(parsePlaylistPage(html)).toEqual({
      title: "80s Hits",
      videos: [
        { videoId: "djV11Xbc914", title: "a-ha - Take On Me", channel: "a-ha", embeddable: true },
        { videoId: "Zi_XLOBDo_Y", title: "Billie Jean", channel: "Michael Jackson", embeddable: true },
      ],
    });
  });

  test("keeps the title when the playlist is longer than the song limit", () => {
    const items = Array.from({ length: MAX_PLAYLIST_SONGS + 5 }, (_, n) => lockup(`v${String(n).padStart(10, "0")}`, `Song ${n}`, "A"));
    const playlist = parsePlaylistPage(playlistPage("Long list", items));
    expect(playlist?.title).toBe("Long list");
    expect(playlist?.videos).toHaveLength(MAX_PLAYLIST_SONGS);
  });

  test("returns null for a page that isn't a playlist", () => {
    expect(parsePlaylistPage("<html>Before you continue</html>")).toBeNull();
    expect(parsePlaylistPage(playlistPage(null, [lockup("djV11Xbc914", "Song", "A")]))).toBeNull();
  });
});

describe("parsePlaylistApiItems", () => {
  test("skips deleted and private entries", () => {
    const videos = parsePlaylistApiItems({
      items: [
        { snippet: { title: "Take On Me", videoOwnerChannelTitle: "a-ha", resourceId: { videoId: "djV11Xbc914" } } },
        { snippet: { title: "Private video", resourceId: { videoId: "aaaaaaaaaaa" } } },
      ],
    });
    expect(videos.map((video) => video.videoId)).toEqual(["djV11Xbc914"]);
  });
});

describe("PlaylistReader", () => {
  test("reports a bad link without fetching", async () => {
    const reader = new PlaylistReader({ fetchImpl: (async () => { throw new Error("should not fetch"); }) as unknown as typeof fetch });
    expect(await reader.read("not a link")).toEqual({ ok: false, reason: "invalid-link" });
  });

  test("reports an empty or missing playlist as not found, and network trouble as unavailable", async () => {
    const empty = new PlaylistReader({ fetchImpl: (async () => new Response(playlistPage("Empty", []))) as unknown as typeof fetch });
    expect(await empty.read("PLCD0445C57F2B7F41")).toEqual({ ok: false, reason: "not-found" });
    const offline = new PlaylistReader({ fetchImpl: (async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch });
    expect(await offline.read("PLCD0445C57F2B7F41")).toEqual({ ok: false, reason: "unavailable" });
  });

  test("reads a song's mix from the song's own page, even with an API key", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return new Response(mixPage("Mix - Take On Me", [{ videoId: "djV11Xbc914", title: { simpleText: "Take On Me" } }]));
    }) as unknown as typeof fetch;
    const outcome = await new PlaylistReader({ fetchImpl, apiKey: "key" }).read("https://www.youtube.com/watch?v=djV11Xbc914&list=RDdjV11Xbc914");
    expect(outcome).toMatchObject({ ok: true, playlist: { title: "Mix - Take On Me" } });
    expect(asked).toEqual(["https://www.youtube.com/watch?v=djV11Xbc914&list=RDdjV11Xbc914"]);
  });

  test("gives the same songs again for ten minutes, then reads afresh", async () => {
    let reads = 0;
    let now = 0;
    const fetchImpl = (async () => new Response(playlistPage(`Read ${++reads}`, [lockup("djV11Xbc914", "Song", "A")]))) as unknown as typeof fetch;
    const reader = new PlaylistReader({ fetchImpl, now: () => now });
    const title = async () => {
      const outcome = await reader.read("PLCD0445C57F2B7F41");
      return outcome.ok ? outcome.playlist.title : outcome.reason;
    };
    expect([await title(), await title()]).toEqual(["Read 1", "Read 1"]);
    now = 10 * 60_000;
    expect(await title()).toBe("Read 2");
  });
});

describe("parseMixPage", () => {
  test("reads the title and songs, skipping entries without a title", () => {
    const html = mixPage("Mix", [
      { videoId: "djV11Xbc914", title: { simpleText: "Take On Me" }, longBylineText: { runs: [{ text: "a-ha" }] } },
      { videoId: "Zi_XLOBDo_Y" },
    ]);
    expect(parseMixPage(html)).toEqual({ title: "Mix", videos: [{ videoId: "djV11Xbc914", title: "Take On Me", channel: "a-ha", embeddable: true }] });
  });

  test("returns null when the page shows no mix", () => {
    expect(parseMixPage(playlistPage("A playlist", []))).toBeNull();
    expect(parseMixPage("<html>Before you continue</html>")).toBeNull();
  });
});
