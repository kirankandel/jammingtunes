import { describe, expect, test } from "bun:test";
import { Activity } from "./activity";

function room(start = new Date(2027, 0, 5, 10, 0)) {
  let now = start.getTime();
  const activity = new Activity(() => now);
  const at = (day: number, hour: number, minute = 0) => void (now = new Date(2027, 0, day, hour, minute).getTime());
  const does = (times: number, name = "Emma") => {
    for (let n = 0; n < times; n++) activity.did(name);
  };
  return { activity, at, does };
}

describe("a change of pace since the last day", () => {
  test("busy yesterday, quiet today, once they've been here an hour", () => {
    const { activity, at, does } = room();
    does(24);
    at(6, 10);
    activity.seen("Emma");
    at(6, 10, 59);
    expect(activity.changeOfPace("Emma")).toBeNull();
    at(6, 11);
    expect(activity.changeOfPace("emma")).toEqual({ kind: "wentQuiet", isYesterday: true });
    does(6);
    expect(activity.changeOfPace("Emma")).toBeNull();
  });

  test("compares the same stretch of time since they arrived, whatever the clock says", () => {
    const { activity, at, does } = room();
    at(5, 19);
    does(10);
    at(5, 21, 30);
    does(30);
    at(6, 14);
    activity.seen("Emma");
    at(6, 16);
    expect(activity.changeOfPace("Emma")).toBeNull();
    at(6, 17);
    expect(activity.changeOfPace("Emma")?.kind).toBe("wentQuiet");
  });

  test("silent yesterday though they stayed a while, busy today", () => {
    const { activity, at, does } = room();
    for (const name of ["Emma", "Jack"]) activity.seen(name);
    at(5, 11, 30);
    activity.seen("Emma");
    at(6, 12);
    for (const name of ["Emma", "Jack"]) does(20, name);
    expect(activity.changeOfPace("Emma")).toEqual({ kind: "cameAlive", isYesterday: true });
    expect(activity.changeOfPace("Jack")).toBeNull();
  });

  test("compares with the last day they were here: before a weekend, a day off, or at a party months ago", () => {
    const { activity, at, does } = room();
    does(20);
    at(8, 10);
    does(20, "Jack");
    at(68, 20);
    for (const name of ["Emma", "Jack"]) activity.seen(name);
    at(68, 22);
    for (const name of ["Emma", "Jack"]) expect(activity.changeOfPace(name)).toEqual({ kind: "wentQuiet", isYesterday: false });
  });

  test("a party past midnight is still the same day", () => {
    const { activity, at, does } = room();
    at(5, 23);
    does(40);
    at(6, 1, 30);
    activity.seen("Emma");
    expect(activity.changeOfPace("Emma")).toBeNull();
    expect(activity.toSnapshot()).toHaveLength(1);
  });

  test("once a day, also after a restart", () => {
    const { activity, at, does } = room();
    does(20);
    at(6, 10);
    activity.seen("Emma");
    at(6, 12);
    activity.teased("Emma");
    const later = new Activity(() => new Date(2027, 0, 6, 13).getTime());
    later.restore(activity.toSnapshot());
    expect(later.changeOfPace("Emma")).toBeNull();
  });

  test("keeps the last five days the room was open", () => {
    const { activity, at } = room();
    for (const day of [5, 12, 19, 40, 41, 75]) {
      at(day, 12);
      activity.seen("Emma");
    }
    expect(activity.toSnapshot().map(({ day }) => day)).toEqual(["2027-01-12", "2027-01-19", "2027-02-09", "2027-02-10", "2027-03-16"]);
  });
});
