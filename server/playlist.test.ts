import { describe, expect, test } from "bun:test";
import { BackgroundList } from "./background";
import { Playback } from "./playback";
import { MAX_PLAYLIST_SONGS, parsePlaylistApiItems, parsePlaylistId, parsePlaylistPage, PlaylistReader } from "./playlist";
import { TrackQueue } from "./queue";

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
});

describe("Background music", () => {
  const host = { seatId: "host", name: "Host" };
  const song = (n: number) => ({ videoId: `bg${String(n).padStart(9, "0")}`, title: `Background ${n}`, channel: "A", embeddable: true });

  test("plays only when no guest song is waiting", () => {
    const queue = new TrackQueue();
    const background = new BackgroundList();
    background.load("Chill", [song(1), song(2)], host);
    const playback = new Playback(queue, Date.now, background);

    playback.startIfIdle();
    expect(playback.current?.track.title).toBe("Background 1");

    queue.add({ videoId: "djV11Xbc914", title: "Emma's pick", channel: "a-ha", embeddable: true }, { seatId: "emma", name: "Emma" });
    playback.finish(playback.current!.track.id);
    expect(playback.current?.track.title).toBe("Emma's pick");

    playback.finish(playback.current!.track.id);
    expect(playback.current?.track.title).toBe("Background 2");
    expect(background.view()).toBeNull();
  });

  test("shows what's left, and survives a restart", () => {
    const background = new BackgroundList();
    background.load("Chill", [song(1), song(2), song(3)], host);
    background.takeNext();
    expect(background.view()).toEqual({ title: "Chill", remaining: 2 });
    const restored = new BackgroundList();
    restored.restore(background.toSnapshot());
    expect(restored.view()).toEqual({ title: "Chill", remaining: 2 });
    restored.clear();
    expect(restored.view()).toBeNull();
  });
});
