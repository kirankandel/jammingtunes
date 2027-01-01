import { MAX_SONG_MINUTES_LIMIT } from "./persistence";
import type { Playback, PlayMode } from "./playback";
import { QUEUE_ORDERS, type QueueOrder } from "./queue";

export type PlayerCommand =
  | { type: "ready" }
  | { type: "ended" | "skip" | "done" | "failed"; trackId: string }
  | { type: "progress"; trackId: string; positionSeconds: number; durationSeconds: number; paused: boolean }
  | { type: "mode"; mode: PlayMode }
  | { type: "shared-qr"; enabled: boolean }
  | { type: "volume"; volume: number }
  | { type: "song-limit"; minutes: number }
  | { type: "shout-outs"; enabled: boolean }
  | { type: "banter"; enabled: boolean }
  | { type: "guest-banter"; enabled: boolean }
  | { type: "queue-order"; order: QueueOrder }
  | { type: "lyrics"; enabled: boolean }
  | { type: "guest-polls"; enabled: boolean };

const TRACK_COMMANDS = new Set(["ended", "skip", "done", "failed"]);
const MODES = new Set<PlayMode>(["embedded", "youtube-music"]);

// The player runs in a browser, so its messages are validated like any other input.
export function parsePlayerCommand(raw: string | Buffer): PlayerCommand | null {
  let data: unknown;
  try {
    data = JSON.parse(String(raw));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;

  if (message.type === "ready") return { type: "ready" };

  if (message.type === "shared-qr") {
    return typeof message.enabled === "boolean" ? { type: "shared-qr", enabled: message.enabled } : null;
  }

  if (message.type === "lyrics") {
    return typeof message.enabled === "boolean" ? { type: "lyrics", enabled: message.enabled } : null;
  }

  if (message.type === "guest-polls") {
    return typeof message.enabled === "boolean" ? { type: "guest-polls", enabled: message.enabled } : null;
  }

  if (message.type === "queue-order") {
    return QUEUE_ORDERS.includes(message.order as QueueOrder) ? { type: "queue-order", order: message.order as QueueOrder } : null;
  }

  if (message.type === "shout-outs") {
    return typeof message.enabled === "boolean" ? { type: "shout-outs", enabled: message.enabled } : null;
  }

  if (message.type === "banter" || message.type === "guest-banter") {
    return typeof message.enabled === "boolean" ? { type: message.type, enabled: message.enabled } : null;
  }

  if (message.type === "volume") {
    const { volume } = message;
    return typeof volume === "number" && Number.isInteger(volume) && volume >= 0 && volume <= 100
      ? { type: "volume", volume }
      : null;
  }

  if (message.type === "song-limit") {
    const { minutes } = message;
    return typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_SONG_MINUTES_LIMIT
      ? { type: "song-limit", minutes }
      : null;
  }

  if (message.type === "mode") {
    return MODES.has(message.mode as PlayMode) ? { type: "mode", mode: message.mode as PlayMode } : null;
  }

  if (typeof message.trackId !== "string") return null;
  const trackId = message.trackId;

  if (typeof message.type === "string" && TRACK_COMMANDS.has(message.type)) {
    return { type: message.type as "ended" | "skip" | "done" | "failed", trackId };
  }

  if (message.type === "progress") {
    const { positionSeconds, durationSeconds, paused } = message;
    if (!isNonNegative(positionSeconds) || !isNonNegative(durationSeconds) || typeof paused !== "boolean") return null;
    return { type: "progress", trackId, positionSeconds, durationSeconds, paused };
  }

  return null;
}

// Returns true when the room state changed and should be broadcast.
export function applyPlayerCommand(
  command: Exclude<PlayerCommand, { type: "ready" } | { type: "shared-qr" } | { type: "volume" } | { type: "song-limit" } | { type: "shout-outs" } | { type: "banter" } | { type: "guest-banter" } | { type: "queue-order" } | { type: "lyrics" } | { type: "guest-polls" }>,
  playback: Playback,
): boolean {
  switch (command.type) {
    case "ended":
    case "done":
      return playback.finish(command.trackId);
    case "skip":
      return playback.finish(command.trackId, "host");
    case "failed":
      return playback.failToEmbed(command.trackId);
    case "progress":
      return playback.report(command.trackId, command);
    case "mode":
      return playback.setMode(command.mode);
  }
}

function isNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
