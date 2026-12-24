// "Recently played": songs that already played, newest first or most loved first, each with
// Add again. Adding goes through the page's own add form, so it follows the same rules and
// shows the same messages.

import { renderKeyed } from "./keyed-list.js";
import { displayTitle } from "./titles.js";

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const SKIPPED_LABELS = { host: "Skipped by host", "co-host": "Skipped by co-host", vote: "Skipped" };

/**
 * @param {{ section: HTMLElement, list: HTMLOListElement, count: HTMLElement, form: HTMLFormElement, input: HTMLInputElement,
 *   renderSong?: (parts: { played: any, time: string, meta: HTMLElement, again: HTMLButtonElement }) => HTMLElement,
 *   onRender?: (songs: number) => void }} parts
 *   renderSong lays out one song's row; onRender follows every redraw, including a new sort.
 */
export function attachHistory({ section, list, count, form, input, renderSong = plainRow, onRender = () => {} }) {
  let sortBy = "latest";
  let last = { history: [], queuedIds: new Set(), playingId: null };
  const sorter = createSortToggle((choice) => {
    sortBy = choice;
    render(last.history, last.queuedIds, last.playingId);
  });
  list.before(sorter);

  list.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-video-id]");
    if (!button) return;
    input.value = `https://www.youtube.com/watch?v=${button.dataset.videoId}`;
    form.requestSubmit();
  });

  /** @param {Array<{videoId: string, title: string, addedBy: {name: string}, playedAt: number, loves: number, skippedBy: "host" | "co-host" | "vote" | null}>} history */
  function render(history, queuedIds, playingId = null) {
    last = { history, queuedIds, playingId };
    section.hidden = history.length === 0;
    count.textContent = history.length === 1 ? "1 song" : `${history.length} songs`;
    const ordered = sortBy === "loved" ? [...history].sort((a, b) => (b.loves ?? 0) - (a.loves ?? 0)) : history;
    renderKeyed(list, ordered, {
      key: (played) => `${played.videoId}@${played.playedAt}`,
      signature: (played) => [played, played.videoId === playingId, queuedIds.has(played.videoId)],
      render: (played) => {
        const playing = played.videoId === playingId;
        const queued = queuedIds.has(played.videoId);
        const again = Object.assign(document.createElement("button"), {
          type: "button",
          className: "text-button",
          textContent: playing ? "Playing" : queued ? "In queue" : "Add again",
          disabled: playing || queued,
        });
        again.dataset.videoId = played.videoId;
        again.setAttribute("aria-label", `Add ${played.title} again`);
        const time = timeFormat.format(played.playedAt);
        const meta = Object.assign(document.createElement("div"), {
          className: "history-meta",
          textContent: [played.addedBy.name, time, played.loves > 0 ? `❤️ ${played.loves}` : null, SKIPPED_LABELS[played.skippedBy]]
            .filter(Boolean)
            .join(" · "),
        });
        return renderSong({ played, time, meta, again });
      },
    });
    onRender(history.length);
  }

  return render;
}

function plainRow({ played, meta, again }) {
  const item = document.createElement("li");
  item.className = "history-item";
  const text = document.createElement("div");
  const title = Object.assign(document.createElement("div"), { className: "history-title", textContent: displayTitle(played.title), title: played.title });
  text.append(title, meta);
  item.append(text, again);
  return item;
}

// Array.sort is stable, so songs with equal loves keep newest first.
function createSortToggle(onChange) {
  const group = document.createElement("div");
  group.className = "history-sort";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Sort recently played");
  const buttons = [
    ["latest", "Latest"],
    ["loved", "Most loved"],
  ].map(([value, label]) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "text-button", textContent: label });
    button.dataset.sort = value;
    button.setAttribute("aria-pressed", String(value === "latest"));
    return button;
  });
  group.append(...buttons);
  group.addEventListener("click", (event) => {
    const chosen = event.target.closest("button[data-sort]");
    if (!chosen) return;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button === chosen));
    onChange(chosen.dataset.sort);
  });
  return group;
}
