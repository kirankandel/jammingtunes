import type { ActivityDay } from "./activity";
import type { BanterReviewSnapshot } from "./banter";
import type { ShoutOutsSnapshot } from "./shout-outs";
import type { QueueOrder } from "./queue";
import type { RememberedDevice } from "./remembered-devices";
import type { ChatMessage } from "./chat";
import type { PollSnapshot } from "./polls";
import type { OpenQuizSnapshot } from "./open-quiz";
import type { QuizSnapshot } from "./quiz";
import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HostRecord } from "./hosts";
import type { PlaybackSnapshot } from "./playback";
import type { QueuedTrack } from "./queue";
import type { SessionSnapshot } from "./sessions";

// Bump when the snapshot shape changes incompatibly; older files are then ignored, not misread.
const SNAPSHOT_VERSION = 1;

export interface HostSettings {
  sharedQr: boolean;
  volume: number;
  // Songs move on after playing this long; 0 means no limit. Sessions saved before this setting
  // existed get the default, because saved settings are merged over the defaults.
  maxSongMinutes: number;
  // Streaks, crowd favourite and milestones in chat, with badges by names.
  shoutOuts: boolean;
  // Lines in chat that tease the host for overdoing it.
  banter: boolean;
  // The same for guests, about their songs and quiz scores.
  guestBanter: boolean;
  queueOrder: QueueOrder;
  // Look up the playing song's lyrics on lrclib.net, which sends it the song's title.
  lyrics: boolean;
  // Guests may start polls; the host and co-hosts always can.
  guestPolls: boolean;
}

export const DEFAULT_MAX_SONG_MINUTES = 15;
export const MAX_SONG_MINUTES_LIMIT = 180;

export interface Snapshot {
  sessions: SessionSnapshot;
  queue: QueuedTrack[];
  playback: PlaybackSnapshot;
  settings: HostSettings;
  // Missing in sessions saved before chat existed.
  chat?: ChatMessage[];
  // Co-host seats in rank order; missing in sessions saved before co-hosts existed.
  cohosts?: string[];
  // People made hosts; missing in sessions saved before they existed.
  hosts?: HostRecord[];
  // Devices that skip the code; missing in sessions saved before they existed.
  rememberedDevices?: RememberedDevice[];
  // Songs saved past each person's queue cap; missing in sessions saved before they existed.
  saved?: QueuedTrack[];
  // Missing in sessions saved before shout-outs existed.
  shoutOuts?: ShoutOutsSnapshot;
  // Missing in sessions saved before polls existed.
  polls?: PollSnapshot[];
  // Finished quizzes; missing in sessions saved before they existed.
  quizzes?: QuizSnapshot[];
  // Open quizzes, running or closed; missing in sessions saved before they existed.
  openQuizzes?: OpenQuizSnapshot[];
  // How much each guest did over the last week; missing in sessions saved before it was counted.
  activity?: ActivityDay[];
  // Banter guests didn't get, and what the host retired; missing in sessions saved before that existed.
  banterReview?: BanterReviewSnapshot;
}

// Per-user app data, not next to the program: a single-file executable may live somewhere
// read-only (Downloads, /Applications), and several users on one machine each get their own.
export function defaultDataDir(): string {
  if (process.env.JT_DATA_DIR) return process.env.JT_DATA_DIR;
  const home = homedir();
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "JammingTunes");
  if (process.platform === "win32") return join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "JammingTunes");
  return join(process.env.XDG_DATA_HOME ?? join(home, ".local", "share"), "jammingtunes");
}

// One row holding the whole session as JSON: the state is small (at most a few hundred
// tracks and seats) and always saved together, so tables per entity would add nothing.
export class SnapshotStore {
  readonly path: string;
  readonly #db: Database;

  constructor(dataDir: string = defaultDataDir()) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.path = join(dataDir, "session.db");
    this.#db = new Database(this.path, { create: true });
    restrictToOwner(this.path);
    this.#db.run("PRAGMA journal_mode = WAL");
    this.#db.run(
      "CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, saved_at INTEGER NOT NULL, data TEXT NOT NULL)",
    );
  }

  load(): Snapshot | null {
    const row = this.#db.query("SELECT version, data FROM snapshot WHERE id = 1").get() as
      | { version: number; data: string }
      | null;
    if (!row) return null;
    if (row.version !== SNAPSHOT_VERSION) {
      console.warn(`Ignoring a saved session from an incompatible version (${row.version}).`);
      return null;
    }
    try {
      return JSON.parse(row.data) as Snapshot;
    } catch (error) {
      console.warn("Ignoring an unreadable saved session:", error);
      return null;
    }
  }

  save(snapshot: Snapshot): void {
    this.#db
      .query("INSERT OR REPLACE INTO snapshot (id, version, saved_at, data) VALUES (1, ?, ?, ?)")
      .run(SNAPSHOT_VERSION, Date.now(), JSON.stringify(snapshot));
  }

  clear(): void {
    this.#db.run("DELETE FROM snapshot");
  }

  close(): void {
    this.#db.close();
  }
}

// Seat hashes and invite codes are in here; other accounts on the machine have no business reading it.
// Windows has no POSIX modes, and the per-user AppData folder already provides that isolation.
function restrictToOwner(path: string): void {
  if (process.platform === "win32") return;
  try {
    chmodSync(path, 0o600);
  } catch (error) {
    console.warn(`Could not restrict permissions on ${path}:`, error);
  }
}

// Saves a moment after the last change, so a burst of updates (or progress reports every
// few seconds) becomes one write instead of many.
export function createDebouncedSaver(save: () => void, delayMs = 1000): { schedule: () => void; flush: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    timer = null;
    try {
      save();
    } catch (error) {
      console.error("Could not save the session:", error);
    }
  };
  return {
    schedule() {
      if (timer === null) timer = setTimeout(run, delayMs);
    },
    flush() {
      if (timer === null) return;
      clearTimeout(timer);
      run();
    },
  };
}
