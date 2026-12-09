import { describe, expect, test } from "bun:test";
import { CoHosts, cohostSlots } from "./cohosts";

describe("cohostSlots", () => {
  test("two always, then one per five guests online", () => {
    expect([0, 1, 9, 10, 14, 15, 19, 20].map(cohostSlots)).toEqual([2, 2, 2, 2, 2, 3, 3, 4]);
  });
});

describe("CoHosts", () => {
  test("appoints in rank order while slots are free", () => {
    const cohosts = new CoHosts();
    expect(cohosts.appoint("emma", 3)).toEqual({ ok: true });
    expect(cohosts.appoint("emma", 3)).toEqual({ ok: false, reason: "already" });
    expect(cohosts.appoint("jack", 3)).toEqual({ ok: true });
    expect(cohosts.appoint("liam", 3)).toEqual({ ok: false, reason: "full" });
    expect(cohosts.appoint("liam", 15)).toEqual({ ok: true });
    expect(cohosts.view(15)).toEqual([
      { seatId: "emma", rank: 1, active: true },
      { seatId: "jack", rank: 2, active: true },
      { seatId: "liam", rank: 3, active: true },
    ]);
  });

  test("pauses the lowest-ranked extras when the crowd shrinks, and restores them", () => {
    const cohosts = new CoHosts();
    for (const seatId of ["emma", "jack", "liam"]) cohosts.appoint(seatId, 15);
    expect(cohosts.isActive("liam", 12)).toBe(false);
    expect(cohosts.isActive("jack", 1)).toBe(true);
    expect(cohosts.isActive("liam", 15)).toBe(true);
    expect(cohosts.isActive("nobody", 15)).toBe(false);
  });

  test("removing one moves everyone below up a rank", () => {
    const cohosts = new CoHosts();
    for (const seatId of ["emma", "jack", "liam"]) cohosts.appoint(seatId, 15);
    expect(cohosts.remove("emma")).toBe(true);
    expect(cohosts.remove("emma")).toBe(false);
    expect(cohosts.isActive("liam", 3)).toBe(true);
  });

  test("saves and restores the ranking", () => {
    const cohosts = new CoHosts();
    cohosts.appoint("emma", 0);
    cohosts.appoint("jack", 0);
    const restored = new CoHosts();
    restored.restore(cohosts.toSnapshot());
    expect(restored.view(0).map((c) => c.seatId)).toEqual(["emma", "jack"]);
    restored.restore(undefined);
    expect(restored.view(0)).toEqual([]);
  });
});
