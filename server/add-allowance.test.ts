import { describe, expect, test } from "bun:test";
import { ADD_WINDOW_MS, AddAllowance } from "./add-allowance";

describe("AddAllowance", () => {
  test("allows three adds, then says when the next one opens up", () => {
    let now = 1_000;
    const allowance = new AddAllowance(() => now);
    expect(allowance.reserve("emma", "a")).toEqual({ ok: true, remaining: 2 });
    now += 60_000;
    expect(allowance.reserve("emma", "b")).toEqual({ ok: true, remaining: 1 });
    expect(allowance.reserve("emma", "c")).toEqual({ ok: true, remaining: 0 });
    expect(allowance.reserve("emma", "d")).toEqual({ ok: false, retryAt: 1_000 + ADD_WINDOW_MS });
    expect(allowance.reserve("jack", "e").ok).toBe(true);
  });

  test("frees a slot once the oldest add is half an hour old", () => {
    let now = 0;
    const allowance = new AddAllowance(() => now);
    for (const key of ["a", "b", "c"]) allowance.reserve("emma", key);
    now = ADD_WINDOW_MS + 1;
    expect(allowance.reserve("emma", "d").ok).toBe(true);
  });

  test("gives the slot back when a song is removed, found by its new name", () => {
    const allowance = new AddAllowance(() => 0);
    allowance.reserve("emma", "pending-1");
    allowance.rename("pending-1", "track-1");
    allowance.reserve("emma", "track-2");
    allowance.reserve("emma", "track-3");
    expect(allowance.reserve("emma", "x").ok).toBe(false);
    allowance.release("track-1");
    expect(allowance.reserve("emma", "track-4")).toEqual({ ok: true, remaining: 0 });
  });
});
