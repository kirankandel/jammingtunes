// YouTube pages embed their content as JSON in a script tag; search and playlists both read it.

const INITIAL_DATA = /var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s;

export const PAGE_HEADERS = { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" } as const;

/** The page's data, or null when it is missing (a consent page, an error page) or unreadable. */
export function readInitialData(html: string): unknown | null {
  const match = INITIAL_DATA.exec(html);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}
