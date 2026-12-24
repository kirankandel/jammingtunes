// Splits Up next into pages that fit its column, so a long queue is turned rather than scrolled.

/**
 * @param {{ key: string, isHeading: boolean }[]} rows  round headings and songs, in order
 * @param {{ available: number, heading: number, song: number, open: number, minSongs: number }} sizes
 *   in pixels; every page has one open song, and holds at least minSongs even if they don't fit
 * @returns {string[][]} the keys on each page. A page that starts partway through a round repeats its heading.
 */
export function shelfPages(rows, { available, heading, song, open, minSongs }) {
  const pages = [];
  let page = [];
  let songs = 0;
  let height = 0;
  let round = null;

  for (const row of rows) {
    if (row.isHeading) {
      round = { key: row.key, onPage: false };
      continue;
    }
    const cost = () => (songs === 0 ? open : song) + (round && !round.onPage ? heading : 0);
    if (songs >= minSongs && height + cost() > available) {
      pages.push(page);
      page = [];
      songs = 0;
      height = 0;
      if (round) round.onPage = false;
    }
    height += cost();
    if (round && !round.onPage) {
      page.push(round.key);
      round.onPage = true;
    }
    page.push(row.key);
    songs += 1;
  }
  if (songs > 0) pages.push(page);
  return pages;
}
