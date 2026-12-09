import { describe, expect, test } from "bun:test";
// The function ships to browsers; it lives with the page scripts and is tested here.
import { mentionParts } from "../public/js/mentions.js";

const emma = { seatId: "seat-emma", name: "Emma" };
const maryJane = { seatId: "seat-mj", name: "Mary Jane" };
const mary = { seatId: "seat-mary", name: "Mary" };
const people = [emma, maryJane, mary];

describe("mentionParts", () => {
  test("finds a mention of someone in the room", () => {
    expect(mentionParts("hey @Emma, your song is next", people)).toEqual(["hey ", emma, ", your song is next"]);
  });

  test("matches names with spaces, preferring the longest name", () => {
    expect(mentionParts("@Mary Jane and @Mary", people)).toEqual([maryJane, " and ", mary]);
  });

  test("ignores case but needs the whole name", () => {
    expect(mentionParts("@emma!", people)).toEqual([emma, "!"]);
    expect(mentionParts("@Emmaline is here", people)).toEqual(["@Emmaline is here"]);
  });

  test("leaves text without known names alone", () => {
    expect(mentionParts("email me at a@b.c", people)).toEqual(["email me at a@b.c"]);
    expect(mentionParts("no mentions", [])).toEqual(["no mentions"]);
  });

  test("names with regex characters are matched literally", () => {
    const dotted = { seatId: "seat-dot", name: "J.R." };
    expect(mentionParts("@J.R. hi", [dotted])).toEqual([dotted, " hi"]);
    expect(mentionParts("@JxRx hi", [dotted])).toEqual(["@JxRx hi"]);
  });
});

describe("mentionParts with unusual letters", () => {
  test("never yields an empty mention, whatever the case folding", () => {
    const isil = { seatId: "seat-isil", name: "İsil" };
    const parts = mentionParts("hi @İsil and @isil and @İSİL", [isil]);
    expect(parts.every((part) => typeof part === "string" || part.seatId === "seat-isil")).toBe(true);
    expect(parts).toContain(isil);
  });
});
