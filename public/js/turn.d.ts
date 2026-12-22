// Types for turn.js, which runs in the browser and is unit-tested from server/turn.test.ts.
interface Track {
  title: string;
  addedBy: { seatId: string };
}

export function describeTurn(
  room: { nowPlaying: { track: Track } | null; queue: readonly Track[] },
  seatId: string | null,
): { state: "playing" | "next" | "waiting" | "none"; title: string; detail: string };
