import { describe, expect, test } from "bun:test";
import { ADD_WINDOW_MS, AddAllowance, MAX_ADDS_PER_WINDOW } from "./add-allowance";

function fill(allowance: AddAllowance, seatId: string, prefix = "k") {
  for (let n = 0; n < MAX_ADDS_PER_WINDOW; n++) allowance.reserve(seatId, `${prefix}${n}`);
}

describe("AddAllowance", () => {
  test("counts down each add, then says when the next one opens up", () => {
    let now = 1_000;
    const allowance = new AddAllowance(() => now);
    expect(allowance.reserve("emma", "a")).toEqual({ ok: true, remaining: MAX_ADDS_PER_WINDOW - 1 });
    now += 60_000;
    for (let n = 2; n <= MAX_ADDS_PER_WINDOW; n++) {
      expect(allowance.reserve("emma", `k${n}`)).toEqual({ ok: true, remaining: MAX_ADDS_PER_WINDOW - n });
    }
    expect(allowance.reserve("emma", "over")).toEqual({ ok: false, retryAt: 1_000 + ADD_WINDOW_MS });
    expect(allowance.reserve("jack", "e").ok).toBe(true);
  });

  test("frees a slot once the oldest add is half an hour old", () => {
    let now = 0;
    const allowance = new AddAllowance(() => now);
    fill(allowance, "emma");
    now = ADD_WINDOW_MS + 1;
    expect(allowance.reserve("emma", "next").ok).toBe(true);
  });

  test("gives the slot back when a song is removed, found by its new name", () => {
    const allowance = new AddAllowance(() => 0);
    allowance.reserve("emma", "pending-1");
    allowance.rename("pending-1", "track-1");
    for (let n = 2; n <= MAX_ADDS_PER_WINDOW; n++) allowance.reserve("emma", `track-${n}`);
    expect(allowance.reserve("emma", "x").ok).toBe(false);
    allowance.release("track-1");
    expect(allowance.reserve("emma", "again")).toEqual({ ok: true, remaining: 0 });
  });
});
