// The deck on another device: the music plays on the host's computer, so play, pause and volume
// are sent there, and the position comes from its reports plus the time since.

/** @param {{ renderProgress: (position: number, duration: number) => void, onError: (message: string) => void }} options */
export function createRemotePlayback({ renderProgress, onError }) {
  let now = null;
  let receivedAt = 0;

  function tick() {
    if (!now || now.status === "needs-host") return;
    const elapsed = now.status === "playing" ? (performance.now() - receivedAt) / 1000 : 0;
    renderProgress(Math.min(now.positionSeconds + elapsed, now.durationSeconds), now.durationSeconds);
  }

  async function control(body) {
    try {
      const response = await fetch("/api/host/control", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) onError((await response.json().catch(() => null))?.error ?? "That didn't reach the deck.");
    } catch (error) {
      console.error("Couldn't control the deck:", error);
      onError("Couldn't reach the host. Check you're on the same Wi-Fi.");
    }
  }

  setInterval(tick, 1000);
  return {
    /** The playing song, from a room update. */
    show(nowPlaying) {
      now = nowPlaying;
      receivedAt = performance.now();
      tick();
    },
    /** A position report, which comes without the rest of the room. */
    progress({ trackId, status, positionSeconds, durationSeconds }) {
      if (now?.track.id !== trackId) return;
      now = { ...now, status, positionSeconds, durationSeconds };
      receivedAt = performance.now();
      tick();
    },
    isPaused: () => now?.status === "paused",
    playOrPause: () => control({ action: now?.status === "paused" ? "resume" : "pause" }),
    setVolume: (volume) => control({ action: "volume", volume }),
  };
}
