import { expect, test } from "bun:test";
import { describeWhosHere } from "../public/js/whos-here.js";

test.each([
  [[], "No guests yet"],
  [["Emma"], "Emma is here"],
  [["Emma", "Jack"], "Emma and Jack are here"],
  [["Emma", "Jack", "Olivia"], "Emma, Jack and Olivia are here"],
  [["Emma", "Jack", "Olivia", "Noah"], "Emma, Jack and 2 more are here"],
])("%j reads as %s", (names, expected) => {
  expect(describeWhosHere(names)).toBe(expected);
});
