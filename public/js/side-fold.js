// Folds one section of a wide page down to a strip, so the rest gets its room. The same button is the
// handle beside an open section and the strip of a folded one, so keyboard focus stays put. The choice
// is remembered on this device, and only counts while the window is wide enough to have sides.

/**
 * @param {object} options
 * @param {HTMLButtonElement} options.button  its data-label names the side
 * @param {HTMLElement} options.page  gets data-<side>-folded, where the page's CSS reads it
 * @param {string} options.side
 * @param {string} options.wideScreen  the media query under which the page has sides
 * @param {string} options.storageKey
 * @param {() => void} [options.onChange]  called when the side comes on screen or leaves it
 */
export function attachSideFold({ button, page, side, wideScreen, storageKey, onChange = () => {} }) {
  const wide = window.matchMedia(wideScreen);
  const { label } = button.dataset;
  let folded = recall(storageKey) === "true";

  function render() {
    page.dataset[`${side}Folded`] = String(folded);
    button.setAttribute("aria-expanded", String(!folded));
    button.title = `${folded ? "Show" : "Hide"} ${label.toLowerCase()}`;
  }

  function set(next) {
    folded = next;
    remember(storageKey, String(folded));
    render();
    onChange();
  }

  const isFolded = () => folded && wide.matches;

  /** Marks the strip when something new is behind it. */
  function setNews(hasNews) {
    button.dataset.news = String(hasNews);
    button.setAttribute("aria-label", hasNews ? `${label}, something new` : label);
  }

  button.addEventListener("click", () => set(!folded));
  wide.addEventListener("change", () => onChange());
  render();
  setNews(false);

  return {
    isFolded,
    setNews,
    open: () => isFolded() && set(false),
    /** Takes the handle away while this is the only section open. */
    setFoldable: (foldable) => (button.hidden = !foldable),
  };
}

/**
 * Keeps the page from being folded away entirely. Call it at the start and whenever a fold changes.
 * @param {ReturnType<typeof attachSideFold>[]} folds
 * @param {ReturnType<typeof attachSideFold>} fallback  opened if all were folded, say from two tabs
 */
export function keepOneOpen(folds, fallback) {
  if (folds.every((fold) => fold.isFolded())) fallback.open();
  const open = folds.filter((fold) => !fold.isFolded());
  for (const fold of folds) fold.setFoldable(open.length > 1 || fold !== open[0]);
}

// Storage can be unavailable (private mode, blocked storage); remembering the fold is a convenience.
function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    console.warn("Could not remember the folded side:", error);
  }
}

function recall(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
