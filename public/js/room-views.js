// What the guest page shows. A phone has one part on screen at a time, chosen with the tabs. A wide
// screen shows everything, except that chat, Quiz & polls and a co-host's People take turns in the
// side panel, which can be folded away. The choices live on the room element, where room.css reads them.

const WIDE_SCREEN = window.matchMedia("(min-width: 720px)");
const SIDE_VIEWS = ["chat", "quiz", "people"];

/**
 * @param {HTMLElement} tabs  the phone's tabs; buttons with data-view
 * @param {HTMLElement} sideSwitch  a wide screen's switch; buttons with data-view for SIDE_VIEWS
 * @param {HTMLElement} room  gets data-view (phone) and data-side (wide)
 * @param {{ isFolded: () => boolean, open: () => void, setNews: (hasNews: boolean) => void }} sideFold  folds the side panel
 * @param {(view: string) => void} onShow  called after a view comes on screen
 */
export function attachRoomViews(tabs, sideSwitch, room, sideFold, onShow) {
  const tabButtons = [...tabs.querySelectorAll("button[data-view]")];
  const sideButtons = [...sideSwitch.querySelectorAll("button[data-view]")];
  const buttons = [...tabButtons, ...sideButtons];
  const labelOf = new Map(buttons.map((button) => [button, button.dataset.label ?? button.textContent]));
  const viewNames = tabButtons.map((button) => button.dataset.view);

  function isShown(view) {
    if (!WIDE_SCREEN.matches) return room.dataset.view === view;
    return !SIDE_VIEWS.includes(view) || (room.dataset.side === view && !sideFold.isFolded());
  }

  const shownViews = () => new Set(viewNames.filter(isShown));
  let shown = shownViews();

  function setUnread(view, unread) {
    const marked = unread && !isShown(view);
    for (const button of buttons.filter((candidate) => candidate.dataset.view === view)) {
      button.dataset.unread = String(marked);
      if (marked) button.setAttribute("aria-label", `${labelOf.get(button)}, something new`);
      else button.removeAttribute("aria-label");
    }
    sideFold.setNews(sideButtons.some((button) => button.dataset.unread === "true"));
  }

  function refresh() {
    for (const button of tabButtons) button.setAttribute("aria-current", String(button.dataset.view === room.dataset.view));
    for (const button of sideButtons) button.setAttribute("aria-current", String(button.dataset.view === room.dataset.side));
    const before = shown;
    shown = shownViews();
    for (const view of shown) {
      if (before.has(view)) continue;
      setUnread(view, false);
      onShow(view);
    }
  }

  function show(view) {
    const changed = room.dataset.view !== view;
    room.dataset.view = view;
    if (SIDE_VIEWS.includes(view)) {
      room.dataset.side = view;
      sideFold.open();
    }
    if (changed && !WIDE_SCREEN.matches) window.scrollTo(0, 0);
    refresh();
  }

  /** Offers a view or takes it away; whoever is on it goes back to where the page starts. */
  function setAvailable(view, available) {
    for (const button of buttons.filter((candidate) => candidate.dataset.view === view)) button.hidden = !available;
    if (available) return;
    if (room.dataset.view === view) room.dataset.view = "turn";
    if (room.dataset.side === view) room.dataset.side = "chat";
    refresh();
  }

  for (const group of [tabs, sideSwitch]) {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-view]");
      if (button) show(button.dataset.view);
    });
  }

  // Turning a phone sideways or resizing a window changes how much fits.
  WIDE_SCREEN.addEventListener("change", refresh);

  return { show, setUnread, setAvailable, isShown, refresh };
}
