import { describe, expect, test } from "bun:test";
// The function ships to browsers; it lives with the page scripts and is tested here.
import { shelfPages } from "../public/js/shelf-pages.js";

const sizes = { available: 300, heading: 30, song: 50, open: 150, minSongs: 1 };
const heading = (key: string) => ({ key, isHeading: true });
const songs = (...keys: string[]) => keys.map((key) => ({ key, isHeading: false }));

describe("shelfPages", () => {
  test("an empty queue has no pages", () => {
    expect(shelfPages([], sizes)).toEqual([]);
  });

  test("songs that fit exactly share one page", () => {
    expect(shelfPages(songs("a", "b", "c", "d"), sizes)).toEqual([["a", "b", "c", "d"]]);
  });

  test("the song that doesn't fit starts the next page", () => {
    expect(shelfPages(songs("a", "b", "c", "d", "e"), sizes)).toEqual([["a", "b", "c", "d"], ["e"]]);
  });

  test("a page that starts partway through a round repeats its heading", () => {
    expect(shelfPages([heading("Later"), ...songs("a", "b", "c", "d")], sizes)).toEqual([
      ["Later", "a", "b", "c"],
      ["Later", "d"],
    ]);
  });

  test("a heading is never left behind without a song under it", () => {
    const rows = [heading("This round"), ...songs("a", "b", "c"), heading("Later"), ...songs("d")];
    expect(shelfPages(rows, sizes)).toEqual([
      ["This round", "a", "b", "c"],
      ["Later", "d"],
    ]);
  });

  test("a very short column still gets the minimum", () => {
    expect(shelfPages(songs("a", "b", "c"), { ...sizes, available: 10, minSongs: 2 })).toEqual([["a", "b"], ["c"]]);
  });
});
