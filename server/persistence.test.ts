import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDebouncedSaver, SnapshotStore, type Snapshot } from "./persistence";

const snapshot: Snapshot = {
  sessions: { accessCode: "482913", sessions: [], invites: [] },
  queue: [],
  playback: { mode: "youtube-music", current: null },
  settings: { sharedQr: false, volume: 40, maxSongMinutes: 20, shoutOuts: true, banter: true, guestBanter: true, queueOrder: "fair", lyrics: true, guestPolls: false },
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "jt-persist-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("SnapshotStore", () => {
  test("starts empty, then returns what was saved, also after reopening", () => {
    const store = new SnapshotStore(dir);
    expect(store.load()).toBeNull();
    store.save(snapshot);
    store.close();

    const reopened = new SnapshotStore(dir);
    expect(reopened.load()).toEqual(snapshot);
    reopened.close();
  });

  test("clear forgets the saved session", () => {
    const store = new SnapshotStore(dir);
    store.save(snapshot);
    store.clear();
    expect(store.load()).toBeNull();
    store.close();
  });

  test("ignores a snapshot written by an incompatible version", () => {
    const store = new SnapshotStore(dir);
    store.save(snapshot);
    store.close();
    const raw = new Database(join(dir, "session.db"));
    raw.run("UPDATE snapshot SET version = 999");
    raw.close();

    const reopened = new SnapshotStore(dir);
    expect(reopened.load()).toBeNull();
    reopened.close();
  });

  test.skipIf(process.platform === "win32")("is readable only by its owner", () => {
    const store = new SnapshotStore(dir);
    expect(statSync(store.path).mode & 0o777).toBe(0o600);
    store.close();
  });
});

describe("createDebouncedSaver", () => {
  test("turns a burst of changes into one save, and flush saves immediately", async () => {
    let saves = 0;
    const saver = createDebouncedSaver(() => saves++, 20);
    for (let i = 0; i < 10; i++) saver.schedule();
    await Bun.sleep(50);
    expect(saves).toBe(1);

    saver.schedule();
    saver.flush();
    expect(saves).toBe(2);
    saver.flush();
    expect(saves).toBe(2);
  });
});
