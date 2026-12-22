// A co-host's controls on their own phone: playback, volume, song limit, guests' requests and
// People. The server decides who is an active co-host and refuses everything else; this module
// only shows the controls when the room state says this seat holds the powers.
import { attachAsks } from "./asks.js";
import { initPeople, renderPeople, setCohosts, setHosts, setSelfSeat } from "./people.js";

const $ = (id) => document.getElementById(id);

/** @param {{ onNeeds: (requests: string[]) => void }} options  called with what's waiting for an answer, by id, whenever it may have changed */
export function attachCohostPanel({ onNeeds }) {
  const panel = $("cohost");
  const rank = $("cohost-rank");
  const play = $("cohost-play");
  const skip = $("cohost-skip");
  const volume = $("cohost-volume");
  const limit = $("cohost-limit");
  const message = $("cohost-message");
  const powers = $("cohost-powers");
  let active = false;
  let waiting = [];
  let asks = [];
  let playbackStatus = null;
  let playingTrackId = null;

  initPeople({ viewerIsHost: false });
  const drawAsks = attachAsks($("asks"), { act: (kind) => control({ action: kind }) });

  play.addEventListener("click", () => control({ action: playbackStatus === "paused" ? "resume" : "pause" }));
  skip.addEventListener("click", () => control({ action: "skip", trackId: playingTrackId }));
  volume.addEventListener("change", () => control({ action: "volume", volume: Number(volume.value) }));
  limit.addEventListener("change", () => {
    const minutes = Number(limit.value);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > Number(limit.max)) {
      return showMessage(`Pick 0 to ${limit.max} minutes.`);
    }
    post("/api/host/song-limit", { minutes });
  });

  function control(body) {
    return post("/api/host/control", body);
  }

  async function post(url, body) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        message.hidden = true;
        return;
      }
      showMessage((await response.json().catch(() => null))?.error ?? `That didn't work (${response.status}).`);
    } catch (error) {
      console.error(error);
      showMessage("Couldn't reach the host.");
    }
  }

  function refreshNeeds() {
    const needs = active ? [...waiting.map((request) => request.id), ...asks.map((ask) => ask.kind)] : [];
    $("needs-you").hidden = needs.length === 0;
    onNeeds(needs);
  }

  function renderAsks(next) {
    asks = next;
    drawAsks(next);
    refreshNeeds();
  }

  function renderPeopleView(view) {
    waiting = view.waiting;
    renderPeople(view);
    refreshNeeds();
  }

  function showMessage(text) {
    message.textContent = text;
    message.dataset.tone = "error";
    message.hidden = false;
  }

  /** Shows or hides the panel for this seat; returns whether the seat holds co-host powers now. */
  function render(room, mySeatId) {
    setSelfSeat(mySeatId);
    setCohosts(room.cohosts ?? []);
    setHosts(room.hosts ?? []);
    const me = (room.cohosts ?? []).find((entry) => entry.seatId === mySeatId);
    active = Boolean(me?.active);
    refreshNeeds();
    panel.hidden = !me;
    if (!me) return false;

    rank.textContent = me.active ? "You're a co-host" : "Paused until more people join";
    powers.hidden = !me.active;
    if (!me.active) return false;

    playbackStatus = room.nowPlaying?.status ?? null;
    playingTrackId = room.nowPlaying?.track.id ?? null;
    const controllable = playbackStatus === "playing" || playbackStatus === "paused";
    play.disabled = !controllable;
    skip.disabled = !room.nowPlaying;
    play.dataset.paused = String(playbackStatus === "paused");
    play.setAttribute("aria-label", playbackStatus === "paused" ? "Resume" : "Pause");
    // Don't yank a control out from under a thumb mid-drag or mid-typing.
    if (document.activeElement !== volume) volume.value = String(room.volume);
    if (document.activeElement !== limit) limit.value = String(room.maxSongMinutes);
    return true;
  }

  return { render, renderPeople: renderPeopleView, renderAsks };
}
