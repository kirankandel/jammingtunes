// Redraws a list without throwing away rows that haven't changed. The room is re-sent whenever
// anything in it changes; rebuilding every row each time reloads thumbnails (a visible flicker)
// and drops hover and focus. A row is kept while its key and signature stay the same.

/**
 * @template T
 * @param {HTMLElement} container
 * @param {T[]} items
 * @param {{
 *   key: (item: T) => string,
 *   signature: (item: T, index: number) => unknown,
 *   render: (item: T, index: number) => HTMLElement,
 * }} options  signature must cover everything render reads, or a stale row is kept.
 */
export function renderKeyed(container, items, { key, signature, render }) {
  const existing = new Map();
  for (const child of container.children) existing.set(child.dataset.key, child);

  const rows = items.map((item, index) => {
    const id = key(item);
    const stamp = JSON.stringify(signature(item, index));
    const previous = existing.get(id);
    if (previous && previous.dataset.signature === stamp) return previous;
    const row = render(item, index);
    row.dataset.key = id;
    row.dataset.signature = stamp;
    return row;
  });

  const unchanged = rows.length === container.children.length && rows.every((row, index) => container.children[index] === row);
  if (!unchanged) container.replaceChildren(...rows);
}
