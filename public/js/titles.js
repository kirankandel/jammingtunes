// Display-only clean-up of YouTube titles: drops bracketed upload labels like "(Official Video)"
// or "[Lyrical Video]" so headlines stay about the song. The stored title is never changed.

const UPLOAD_LABEL =
  /\b(official|video|audio|lyrics?|lyrical|visuali[sz]er|music|4k|hd|hq|remaster(ed)?|m\/?v|explicit|clean|full song|color coded)\b/i;
const BRACKETED = /\s*[([【][^()[\]【】]*[)\]】]/g;

export function displayTitle(title) {
  const cleaned = title
    .replace(BRACKETED, (part) => (UPLOAD_LABEL.test(part) ? "" : part))
    .replace(/\s*[|\-–—:]\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  // Never clean a title away entirely.
  return cleaned || title;
}
