// "Recently played": songs that already played, newest first, each with Add again. Adding goes
// through the page's own add form, so it follows the same rules and shows the same messages.

import { displayTitle } from "./titles.js";

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * @param {{ section: HTMLElement, list: HTMLOListElement, count: HTMLElement, form: HTMLFormElement, input: HTMLInputElement }} parts
 */
export function attachHistory({ section, list, count, form, input }) {
  list.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-video-id]");
    if (!button) return;
    input.value = `https://www.youtube.com/watch?v=${button.dataset.videoId}`;
    form.requestSubmit();
  });

  /** @param {Array<{videoId: string, title: string, addedBy: {name: string}, playedAt: number}>} history */
  return function renderHistory(history, queuedIds) {
    section.hidden = history.length === 0;
    count.textContent = history.length === 1 ? "1 song" : `${history.length} songs`;
    list.replaceChildren(
      ...history.map((played) => {
        const item = document.createElement("li");
        item.className = "history-item";
        const text = document.createElement("div");
        text.append(
          Object.assign(document.createElement("div"), {
            className: "history-title",
            textContent: displayTitle(played.title),
            title: played.title,
          }),
          Object.assign(document.createElement("div"), {
            className: "history-meta",
            textContent: `${played.addedBy.name} · ${timeFormat.format(played.playedAt)}`,
          }),
        );
        const queued = queuedIds.has(played.videoId);
        const again = Object.assign(document.createElement("button"), {
          type: "button",
          className: "text-button",
          textContent: queued ? "In queue" : "Add again",
          disabled: queued,
        });
        again.dataset.videoId = played.videoId;
        again.setAttribute("aria-label", `Add ${played.title} again`);
        item.append(text, again);
        return item;
      }),
    );
  };
}
