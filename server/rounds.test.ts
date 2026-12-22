import { describe, expect, test } from "bun:test";
import { groupByRound, hasRounds } from "../public/js/rounds.js";

const song = (id: string, seatId: string) => ({ id, addedBy: { seatId } });
const titlesAndIds = (groups: ReturnType<typeof groupByRound<ReturnType<typeof song>>>) =>
  groups.map(({ title, tracks }) => [title, tracks.map((track) => track.id)]);

describe("groupByRound", () => {
  test("the playing person has had their song this round", () => {
    const queue = [song("jack-1", "jack"), song("host-1", "host"), song("emma-1", "emma"), song("jack-2", "jack")];
    expect(titlesAndIds(groupByRound(queue, "emma", "fair"))).toEqual([
      ["This round", ["jack-1", "host-1"]],
      ["Next round", ["emma-1", "jack-2"]],
    ]);
  });

  test("every round after the next one is under Later", () => {
    const queue = ["1", "2", "3", "4"].map((id) => song(id, "jack"));
    expect(titlesAndIds(groupByRound(queue, null, "fair"))).toEqual([
      ["This round", ["1"]],
      ["Next round", ["2"]],
      ["Later", ["3", "4"]],
    ]);
  });

  test("with nothing playing, everyone's first song is in this round", () => {
    const queue = [song("emma-1", "emma"), song("jack-1", "jack")];
    expect(titlesAndIds(groupByRound(queue, null, "fair"))).toEqual([["This round", ["emma-1", "jack-1"]]]);
  });

  test("votes within turns keeps the rounds", () => {
    const queue = [song("jack-1", "jack"), song("jack-2", "jack")];
    expect(groupByRound(queue, null, "vote")).toEqual(groupByRound(queue, null, "fair"));
  });

  test.each(["top", "open"] as const)("%s order has no rounds, so it is one untitled list", (order) => {
    const queue = [song("jack-1", "jack"), song("jack-2", "jack")];
    expect(titlesAndIds(groupByRound(queue, null, order))).toEqual([[null, ["jack-1", "jack-2"]]]);
  });

  test("songs the host moved stay in play order, never under an earlier heading", () => {
    const queue = [song("emma-1", "emma"), song("emma-2", "emma"), song("jack-1", "jack")];
    expect(titlesAndIds(groupByRound(queue, null, "fair"))).toEqual([
      ["This round", ["emma-1"]],
      ["Next round", ["emma-2", "jack-1"]],
    ]);
  });

  test.each(["fair", "open"] as const)("an empty queue has no groups in %s order", (order) => {
    expect(groupByRound([], "emma", order)).toEqual([]);
  });
});

test.each([
  ["fair", true],
  ["vote", true],
  ["top", false],
  ["open", false],
] as const)("%s order has rounds: %p", (order, expected) => {
  expect(hasRounds(order)).toBe(expected);
});
