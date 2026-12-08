import { describe, expect, test } from "bun:test";
import { lookupVideo, parseVideoId } from "./youtube";

const ID = "dQw4w9WgXcQ";

describe("parseVideoId", () => {
  test.each([
    ID,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?list=PL123&v=${ID}&t=42s`,
    `youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}&si=abc`,
    `https://youtu.be/${ID}?si=share`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
    `  ${ID}  `,
  ])("reads the id from %s", (input) => {
    expect(parseVideoId(input)).toBe(ID);
  });

  test.each([
    "",
    "never gonna give you up",
    "https://vimeo.com/123456",
    `https://evil.example/watch?v=${ID}`,
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/@RickAstleyYT",
  ])("rejects %p", (input) => {
    expect(parseVideoId(input)).toBeNull();
  });
});

describe("lookupVideo", () => {
  const respond = (status: number, body: unknown = {}) =>
    (async () => Response.json(body, { status })) as unknown as typeof fetch;

  test("returns title and channel", async () => {
    const result = await lookupVideo(ID, respond(200, { title: "Song", author_name: "Artist" }));
    expect(result).toEqual({ ok: true, video: { videoId: ID, title: "Song", channel: "Artist", embeddable: true } });
  });

  test("still accepts videos that block embedding, flagged for playback on YouTube", async () => {
    for (const status of [401, 403]) {
      const result = await lookupVideo(ID, respond(status));
      expect(result.ok && result.video.embeddable).toBe(false);
    }
  });

  test("maps missing videos to not-found", async () => {
    expect(await lookupVideo(ID, respond(400))).toEqual({ ok: false, reason: "not-found" });
    expect(await lookupVideo(ID, respond(404))).toEqual({ ok: false, reason: "not-found" });
  });

  test("maps network and server errors to unreachable", async () => {
    const offline = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    expect(await lookupVideo(ID, offline)).toEqual({ ok: false, reason: "unreachable" });
    expect(await lookupVideo(ID, respond(503))).toEqual({ ok: false, reason: "unreachable" });
  });
});
