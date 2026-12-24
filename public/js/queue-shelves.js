// Where the queue has a column of its own, Up next, Saved and Played take turns filling it, so none
// of them squeezes the others. Elsewhere they follow each other down the page and this stays out of the way.

const UP_NEXT = "up";

/**
 * @param {{
 *   nav: HTMLElement,
 *   column: HTMLElement,
 *   paged: MediaQueryList,
 *   played: HTMLDetailsElement,
 *   onShow: (shelf: string) => void,
 * }} options
 *   nav's buttons each name a shelf in data-shelf; column gets the one showing, where room.css reads
 *   it; played folds away elsewhere, so it's opened when its shelf is chosen.
 */
export function attachQueueShelves({ nav, column, paged, played, onShow }) {
  const buttons = [...nav.querySelectorAll("button[data-shelf]")];

  function show(shelf) {
    column.dataset.shelf = shelf;
    for (const button of buttons) button.setAttribute("aria-current", String(button.dataset.shelf === shelf));
    if (shelf === played.id && paged.matches) played.open = true;
    column.scrollTop = 0;
    onShow(shelf);
  }

  /** Up next is always offered; the others only while they hold something. */
  function setCount(shelf, count) {
    const button = buttons.find((candidate) => candidate.dataset.shelf === shelf);
    button.querySelector("[data-count]").textContent = String(count);
    button.hidden = count === 0 && shelf !== UP_NEXT;
    if (button.hidden && column.dataset.shelf === shelf) show(UP_NEXT);
  }

  nav.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-shelf]");
    if (button) show(button.dataset.shelf);
  });
  paged.addEventListener("change", () => show(column.dataset.shelf));

  return { setCount };
}
