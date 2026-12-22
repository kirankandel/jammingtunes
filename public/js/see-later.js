// On a laptop the queue scrolls inside its own column, where it's easy to miss that it goes on.
// While songs lie below the fold, a hint over the last row says so and scrolls to them.

const SCROLL_SHARE = 0.8; // of the column, so the last song seen stays on screen for context

/**
 * @param {{ hint: HTMLElement, scroller: HTMLElement, list: HTMLElement }} parts
 *   hint holds the button; list is the songs, which may be followed by other content in scroller.
 */
export function attachSeeLater({ hint, scroller, list }) {
  function update() {
    const hiddenBelow = list.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
    hint.dataset.shown = String(hiddenBelow > 1);
  }

  hint.querySelector("button").addEventListener("click", () => {
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollBy({ top: scroller.clientHeight * SCROLL_SHARE, behavior: smooth ? "smooth" : "auto" });
  });

  scroller.addEventListener("scroll", update, { passive: true });
  const sizes = new ResizeObserver(update);
  sizes.observe(scroller);
  sizes.observe(list);
}
