// Each person's chat colour, used by chat and mentions alike.

// Matches the .name-tone-* colours in components.css.
const NAME_TONES = 6;

/** The same person always gets the same name colour. */
export function nameTone(seatId) {
  let hash = 0;
  for (const char of seatId) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `name-tone-${hash % NAME_TONES}`;
}
