// "Emma, Jack and 3 more are here", for the deck's top bar.

const MOST_NAMES = 3;

/** @param {readonly string[]} names guests online, without the host */
export function describeWhosHere(names) {
  if (names.length === 0) return "No guests yet";
  if (names.length === 1) return `${names[0]} is here`;
  const shown = names.length > MOST_NAMES ? names.slice(0, MOST_NAMES - 1) : names.slice(0, -1);
  const last = names.length > MOST_NAMES ? `${names.length - shown.length} more` : names.at(-1);
  return `${shown.join(", ")} and ${last} are here`;
}
