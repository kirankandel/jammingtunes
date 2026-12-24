// A list of songs as a shelf of records: every song is a spine, and one at a time is pulled out to show its
// picture and controls. Where the list has a column of its own, the shelf is split into pages that
// fit it; elsewhere the page itself scrolls and every song is there.
import { shelfPages } from "./shelf-pages.js";

// Fewer than this and turning pages is more work than scrolling, so the column scrolls instead.
const MIN_SONGS = 3;

/**
 * @param {{
 *   list: HTMLElement,
 *   column: HTMLElement,
 *   pager: HTMLElement,
 *   paged: MediaQueryList,
 *   showsAll?: () => boolean,
 * }} options
 *   list's songs are .spine rows with a data-key; column is what scrolls around the list; pager is
 *   an empty element after the list; showsAll is true while every song has to be in reach.
 * @returns {{ refresh: () => void }}  call refresh after the list has been redrawn
 */
export function attachRecordShelf({ list, column, pager, paged, showsAll = () => false }) {
  const range = document.createElement("span");
  range.setAttribute("role", "status");
  range.dataset.range = "";
  const back = turnButton("back", "Back");
  const more = turnButton("more", "More songs");
  pager.append(range, back, more);
  let page = 0;
  // The song this person last pulled out. The shelf stays on its page, even if the song moves.
  let chosen = null;

  // Read from a song, since an open one is shorter where the list is wide.
  const size = (name) => parseFloat(getComputedStyle(list.querySelector(".spine")).getPropertyValue(name));

  function outerHeight(element) {
    if (element.offsetHeight === 0) return 0;
    const { marginTop, marginBottom } = getComputedStyle(element);
    return element.offsetHeight + parseFloat(marginTop) + parseFloat(marginBottom);
  }

  // What's left for songs once everything else in the column has its place.
  function availableHeight() {
    const above = list.getBoundingClientRect().top - column.getBoundingClientRect().top + column.scrollTop;
    let below = 0;
    for (let next = list.nextElementSibling; next; next = next.nextElementSibling) {
      if (next !== pager) below += outerHeight(next);
    }
    return column.clientHeight - above - below;
  }

  function split(rows) {
    const everything = [rows.map((row) => row.dataset.key)];
    if (!paged.matches || showsAll() || rows.length === 0) return everything;
    const entries = rows.map((row) => ({ key: row.dataset.key, isHeading: !row.matches(".spine") }));
    const sizes = { heading: size("--heading-height"), song: size("--spine-height"), open: size("--open-height"), minSongs: MIN_SONGS };
    const available = availableHeight();
    const unturned = shelfPages(entries, { ...sizes, available });
    return unturned.length <= 1 ? everything : shelfPages(entries, { ...sizes, available: available - size("--pager-height") });
  }

  // A redraw replaces the open record's row, which would slide open again each time, so only a click animates.
  function refresh({ animate = false } = {}) {
    list.dataset.pulling = String(animate);
    const rows = [...list.children];
    // Off screen there's nothing to measure; it's called again when the shelf comes back. An empty
    // list is hidden too, but its page buttons still have to go.
    if (paged.matches && rows.length > 0 && !list.checkVisibility()) return;
    const spines = rows.filter((row) => row.matches(".spine"));
    if (!spines.some((spine) => spine.dataset.key === chosen)) chosen = null;

    const pages = split(rows);
    const chosenPage = pages.findIndex((keys) => keys.includes(chosen));
    page = chosen !== null && chosenPage !== -1 ? chosenPage : Math.min(page, pages.length - 1);
    const shown = new Set(pages[page]);
    for (const row of rows) row.hidden = !shown.has(row.dataset.key);

    const onPage = spines.filter((spine) => !spine.hidden);
    const open = onPage.find((spine) => spine.dataset.key === chosen) ?? onPage[0];
    for (const spine of spines) {
      spine.classList.toggle("is-open", spine === open);
      spine.querySelector(".spine-toggle").setAttribute("aria-expanded", String(spine === open));
    }

    pager.hidden = pages.length <= 1;
    const first = spines.indexOf(onPage[0]) + 1;
    const text = pager.hidden ? "" : `${first} to ${first + onPage.length - 1} of ${spines.length}`;
    // Announced to screen readers, so only touched when it changes.
    if (range.textContent !== text) range.textContent = text;
    back.disabled = page === 0;
    more.disabled = page >= pages.length - 1;
  }

  function turn(step) {
    chosen = null;
    page += step;
    column.scrollTop = 0;
    refresh();
  }

  list.addEventListener("click", (event) => {
    const control = event.target.closest(".spine-toggle, .track-actions");
    if (!control) return;
    chosen = control.closest(".spine").dataset.key;
    refresh({ animate: true });
  });
  back.addEventListener("click", () => turn(-1));
  more.addEventListener("click", () => turn(1));
  paged.addEventListener("change", () => refresh());

  const sizes = new ResizeObserver(() => refresh());
  sizes.observe(column);
  for (const element of list.parentElement.children) {
    if (element !== list && element !== pager) sizes.observe(element);
  }

  return { refresh: () => refresh() };
}

function turnButton(turn, text) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: text });
  button.dataset.turn = turn;
  return button;
}
