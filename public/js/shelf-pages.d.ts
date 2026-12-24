// Types for shelf-pages.js, which runs in the browser and is unit-tested from server/shelf-pages.test.ts.
export function shelfPages(
  rows: readonly { key: string; isHeading: boolean }[],
  sizes: { available: number; heading: number; song: number; open: number; minSongs: number },
): string[][];
