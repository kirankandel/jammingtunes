// The phone's tabs: My turn, Queue and Chat. The page is one document at every size; on a wide
// screen every part shows at once, so the choice only matters below the breakpoint in room.css.

const WIDE_SCREEN = window.matchMedia("(min-width: 720px)");

/**
 * @param {HTMLElement} nav  holds buttons with data-view
 * @param {HTMLElement} room  gets data-view, which room.css reads
 * @param {(view: string) => void} onShow  called after a view comes on screen
 */
export function attachRoomViews(nav, room, onShow) {
  const buttons = [...nav.querySelectorAll("button[data-view]")];
  const labelOf = new Map(buttons.map((button) => [button, button.textContent]));

  const isShown = (view) => WIDE_SCREEN.matches || room.dataset.view === view;

  function setUnread(button, unread) {
    button.dataset.unread = String(unread);
    if (unread) button.setAttribute("aria-label", `${labelOf.get(button)}, something new`);
    else button.removeAttribute("aria-label");
  }

  function show(view) {
    const changed = room.dataset.view !== view;
    room.dataset.view = view;
    for (const button of buttons) {
      const current = button.dataset.view === view;
      button.setAttribute("aria-current", String(current));
      if (current) setUnread(button, false);
    }
    if (!changed) return;
    if (!WIDE_SCREEN.matches) window.scrollTo(0, 0);
    onShow(view);
  }

  function markUnread(view) {
    const button = buttons.find((candidate) => candidate.dataset.view === view);
    if (button && !isShown(view)) setUnread(button, true);
  }

  nav.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-view]");
    if (button) show(button.dataset.view);
  });

  // Turning a phone sideways or widening a window brings everything on screen at once.
  WIDE_SCREEN.addEventListener("change", () => {
    if (!WIDE_SCREEN.matches) return;
    for (const button of buttons) {
      setUnread(button, false);
      if (button.dataset.view !== room.dataset.view) onShow(button.dataset.view);
    }
  });

  return { show, markUnread, isShown };
}
