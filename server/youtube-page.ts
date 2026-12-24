// YouTube pages embed their content as JSON in a script tag; search and playlists both read it.

// YouTube serves two layouts side by side: a script that sets a variable, and a tag holding plain JSON.
const INITIAL_DATA = [
  /var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s,
  /<script[^>]*\bid="yt-initial-data"[^>]*>\s*(\{.+?\})\s*<\/script>/s,
];

export const PAGE_HEADERS = { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" } as const;

/** The page's data, or null when it is missing (a consent page, an error page) or unreadable. */
export function readInitialData(html: string): unknown | null {
  const json = INITIAL_DATA.map((layout) => layout.exec(html)?.[1]).find(Boolean);
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
