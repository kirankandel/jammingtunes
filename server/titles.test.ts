import { describe, expect, test } from "bun:test";
// The function ships to browsers; it lives with the page scripts and is tested here.
import { displayTitle } from "../public/js/titles.js";

describe("displayTitle", () => {
  test.each([
    ["Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)", "Rick Astley - Never Gonna Give You Up"],
    ["Ed Sheeran - Shape of You (Official Music Video)", "Ed Sheeran - Shape of You"],
    ["Bimbaakash- Najeek [Lyrical Video]", "Bimbaakash- Najeek"],
    ["Bairan – Animated Love Story | Banjaare (Official Video)", "Bairan – Animated Love Story | Banjaare"],
    ["PSY - GANGNAM STYLE(강남스타일) M/V", "PSY - GANGNAM STYLE(강남스타일) M/V"],
    ["Luis Fonsi - Despacito ft. Daddy Yankee", "Luis Fonsi - Despacito ft. Daddy Yankee"],
    ["Song (feat. Someone) [Official Audio]", "Song (feat. Someone)"],
    ["Track (Live at Wembley)", "Track (Live at Wembley)"],
  ])("%s", (raw, expected) => {
    expect(displayTitle(raw)).toBe(expected);
  });

  test("never empties a title", () => {
    expect(displayTitle("(Official Video)")).toBe("(Official Video)");
  });
});
