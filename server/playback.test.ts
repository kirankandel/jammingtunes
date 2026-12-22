import { describe, expect, test } from "bun:test";
import { changedBeyondPosition, MAX_HISTORY, Playback, type PlayedTrack } from "./playback";
import { TrackQueue } from "./queue";

const guest = { seatId: "seat-1", name: "Kiran" };

function setup(...embeddable: boolean[]) {
  const queue = new TrackQueue();
  embeddable.forEach((ok, n) =>
    queue.add({ videoId: `vid${String(n).padStart(8, "0")}`, title: `Song ${n}`, channel: "A", embeddable: ok }, guest),
  );
  return { queue, playback: new Playback(queue) };
}

const progress = { positionSeconds: 30, durationSeconds: 200, paused: false };

describe("Playback", () => {
  test("is idle with an empty queue", () => {
    const { playback } = setup();
    expect(playback.startIfIdle()).toBe(false);
    expect(playback.current).toBeNull();
  });

  test("starts the first track and takes it out of the queue", () => {
    const { queue, playback } = setup(true, true);
    expect(playback.startIfIdle()).toBe(true);
    expect(playback.current?.track.title).toBe("Song 0");
    expect(playback.current?.status).toBe("playing");
    expect(queue.tracks).toHaveLength(1);
  });

  test("does not restart while something is playing", () => {
    const { playback } = setup(true, true);
    playback.startIfIdle();
    expect(playback.startIfIdle()).toBe(false);
    expect(playback.current?.track.title).toBe("Song 0");
  });

  test("tells its listener when a song ends, and who skipped it", () => {
    const { playback } = setup(true, true, true);
    const ended: Pick<PlayedTrack, "title" | "skippedBy">[] = [];
    playback.onEnded(({ title, skippedBy }) => ended.push({ title, skippedBy }));
    playback.startIfIdle();
    playback.finish(playback.current!.track.id);
    playback.finish(playback.current!.track.id, "vote");
    expect(ended).toEqual([
      { title: "Song 0", skippedBy: null },
      { title: "Song 1", skippedBy: "vote" },
    ]);
  });

  test("finishing advances exactly once, even if 'ended' arrives twice", () => {
    const { playback } = setup(true, true, true);
    playback.startIfIdle();
    const firstId = playback.current!.track.id;

    expect(playback.finish(firstId)).toBe(true);
    expect(playback.finish(firstId)).toBe(false);
    expect(playback.current?.track.title).toBe("Song 1");
  });

  test("goes idle after the last track", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    playback.finish(playback.current!.track.id);
    expect(playback.current).toBeNull();
  });

  test("hands tracks that block embedding to the host", () => {
    const { playback } = setup(false);
    playback.startIfIdle();
    expect(playback.current).toMatchObject({ status: "needs-host", reason: "blocked-on-add" });
  });

  test("a playback failure hands the current track to the host", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    expect(playback.failToEmbed(playback.current!.track.id)).toBe(true);
    expect(playback.current).toMatchObject({ status: "needs-host", reason: "blocked-on-play" });
  });

  test("records progress and pause state, ignoring reports for other tracks", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    expect(playback.report("someone-else", progress)).toBe(false);
    expect(playback.report(playback.current!.track.id, { ...progress, paused: true })).toBe(true);
    expect(playback.current).toMatchObject({ status: "paused", positionSeconds: 30, durationSeconds: 200 });
  });

  test("YouTube Music mode hands every track to the host, and switching back resumes the built-in player", () => {
    const { playback } = setup(true);
    playback.startIfIdle();

    playback.setMode("youtube-music");
    expect(playback.current).toMatchObject({ status: "needs-host", reason: "youtube-music-mode" });

    playback.setMode("embedded");
    expect(playback.current).toMatchObject({ status: "playing", reason: null });
  });

  test("a track that failed to embed stays with the host when switching modes", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    playback.failToEmbed(playback.current!.track.id);
    playback.setMode("youtube-music");
    playback.setMode("embedded");
    expect(playback.current?.reason).toBe("blocked-on-play");
  });

  test("shows a playing track as paused when the host disconnects", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    expect(playback.hostDisconnected()).toBe(true);
    expect(playback.current?.status).toBe("paused");
  });

  test("restores mode and the current song, paused until the host starts again", () => {
    const { playback } = setup(true);
    playback.setMode("youtube-music");
    playback.setMode("embedded");
    playback.startIfIdle();
    playback.report(playback.current!.track.id, progress);

    const { playback: restored } = setup();
    restored.restore(JSON.parse(JSON.stringify(playback.toSnapshot())));
    expect(restored.mode).toBe("embedded");
    expect(restored.current).toMatchObject({ status: "paused", positionSeconds: 30 });
  });

  test("clear stops the song but keeps the mode", () => {
    const { playback } = setup(true);
    playback.setMode("youtube-music");
    playback.startIfIdle();
    playback.clear();
    expect(playback.current).toBeNull();
    expect(playback.mode).toBe("youtube-music");
  });

  test("renameOwner updates the playing song's owner name", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    playback.renameOwner(guest.seatId, "Kiran K");
    expect(playback.current?.track.addedBy.name).toBe("Kiran K");
    playback.renameOwner("someone-else", "Nope");
    expect(playback.current?.track.addedBy.name).toBe("Kiran K");
  });
});

describe("Playback history", () => {
  test("records each song as it finishes, newest first", () => {
    const { playback } = setup(true, true, true);
    playback.startIfIdle();
    playback.finish(playback.current!.track.id);
    playback.finish(playback.current!.track.id);
    expect(playback.history.map((played) => played.title)).toEqual(["Song 1", "Song 0"]);
    expect(playback.history[0]?.addedBy).toEqual(guest);
  });

  test("keeps who skipped each song, also after a restart", () => {
    const { queue, playback } = setup(true, true, true);
    playback.startIfIdle();
    playback.finish(playback.current!.track.id);
    playback.finish(playback.current!.track.id, "vote");
    playback.finish(playback.current!.track.id, "host");
    const restored = new Playback(queue);
    restored.restore(playback.toSnapshot());
    expect(restored.history.map((played) => played.skippedBy)).toEqual(["host", "vote", null]);
  });

  test("keeps only the most recent songs", () => {
    // One song each from many people, since a single person may only queue a few.
    const queue = new TrackQueue();
    for (let n = 0; n < MAX_HISTORY + 3; n++) {
      const video = { videoId: `vid${String(n).padStart(8, "0")}`, title: `Song ${n}`, channel: "A", embeddable: true };
      queue.add(video, { seatId: `seat-${n}`, name: `Guest ${n}` });
    }
    const playback = new Playback(queue);
    playback.startIfIdle();
    while (playback.current) playback.finish(playback.current.track.id);
    expect(playback.history).toHaveLength(MAX_HISTORY);
    expect(playback.history[0]?.title).toBe(`Song ${MAX_HISTORY + 2}`);
  });

  test("is saved, restored, and cleared with a new session", () => {
    const { queue, playback } = setup(true, true);
    playback.startIfIdle();
    playback.finish(playback.current!.track.id);
    const restored = new Playback(queue);
    restored.restore(playback.toSnapshot());
    expect(restored.history.map((played) => played.title)).toEqual(["Song 0"]);
    restored.clear();
    expect(restored.history).toEqual([]);
  });

  test("restores snapshots saved before history existed", () => {
    const { queue } = setup();
    const playback = new Playback(queue);
    playback.restore({ mode: "embedded", current: null } as never);
    expect(playback.history).toEqual([]);
  });
});

describe("Playback song limit", () => {
  test("passes the limit once the song has played that long", () => {
    const { playback } = setup(true);
    playback.startIfIdle();
    const id = playback.current!.track.id;
    playback.report(id, { positionSeconds: 899, durationSeconds: 3600, paused: false });
    expect(playback.passedLimit(900)).toBe(false);
    playback.report(id, { positionSeconds: 900, durationSeconds: 3600, paused: false });
    expect(playback.passedLimit(900)).toBe(true);
  });

  test("never passes a limit of zero, or when nothing plays", () => {
    const { playback } = setup(true);
    expect(playback.passedLimit(900)).toBe(false);
    playback.startIfIdle();
    playback.report(playback.current!.track.id, { positionSeconds: 5000, durationSeconds: 6000, paused: false });
    expect(playback.passedLimit(0)).toBe(false);
  });
});

describe("Playback history loves", () => {
  test("records the love count a song had when it finished", () => {
    const queue = new TrackQueue();
    queue.add({ videoId: "lv000000001", title: "Loved", channel: "A", embeddable: true }, { seatId: "emma", name: "Emma" });
    const playback = new Playback(queue, Date.now, null, () => 4);
    playback.startIfIdle();
    playback.finish(playback.current!.track.id);
    expect(playback.history[0]?.loves).toBe(4);
  });

  test("restores old sessions: capped to the limit, missing counts as zero, no skips", () => {
    const old = Array.from({ length: 30 }, (_, n) => ({ videoId: `old${n}`, title: `Old ${n}`, channel: "A", addedBy: { seatId: "s", name: "S" }, playedAt: n }));
    const playback = new Playback(new TrackQueue());
    playback.restore({ mode: "embedded", current: null, history: old as never });
    expect(playback.history).toHaveLength(MAX_HISTORY);
    expect(playback.history[0]?.loves).toBe(0);
    expect(playback.history[0]?.skippedBy).toBeNull();
  });
});

describe("changedBeyondPosition", () => {
  test("a position tick alone isn't a change; pause, resume or a new song is", () => {
    const { playback } = setup(true, true);
    playback.startIfIdle();
    const playing = playback.current!;
    playback.report(playing.track.id, { positionSeconds: 30, durationSeconds: 200, paused: false });
    const ticked = playback.current!;
    expect(changedBeyondPosition(playing, ticked)).toBe(false);

    playback.report(playing.track.id, { positionSeconds: 31, durationSeconds: 200, paused: true });
    expect(changedBeyondPosition(ticked, playback.current)).toBe(true);

    const paused = playback.current!;
    playback.finish(playing.track.id);
    expect(changedBeyondPosition(paused, playback.current)).toBe(true);
    expect(changedBeyondPosition(null, null)).toBe(false);
    expect(changedBeyondPosition(paused, null)).toBe(true);
  });
});
