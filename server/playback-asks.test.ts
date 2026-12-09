import { describe, expect, test } from "bun:test";
import { ASK_COOLDOWN_MS, ASK_LIFETIME_MS, isAskKind, PlaybackAsks } from "./playback-asks";

const emma = { seatId: "emma", name: "Emma" };
const jack = { seatId: "jack", name: "Jack" };

describe("PlaybackAsks", () => {
  test("collects everyone asking for the same thing into one ask", () => {
    const asks = new PlaybackAsks(() => 0);
    asks.ask("louder", emma);
    asks.ask("louder", jack);
    asks.ask("pause", { seatId: "liam", name: "Liam" });
    expect(asks.list().map((ask) => [ask.kind, ask.names])).toEqual([
      ["pause", ["Liam"]],
      ["louder", ["Emma", "Jack"]],
    ]);
  });

  test("lets each person ask only once per cooldown", () => {
    let now = 0;
    const asks = new PlaybackAsks(() => now);
    expect(asks.ask("louder", emma)).toEqual({ ok: true });
    now = ASK_COOLDOWN_MS - 1;
    expect(asks.ask("pause", emma)).toEqual({ ok: false, reason: "too-soon", retryAt: ASK_COOLDOWN_MS });
    now = ASK_COOLDOWN_MS;
    expect(asks.ask("louder", emma)).toEqual({ ok: true });
    expect(asks.list()[0]?.names).toEqual(["Emma"]);
  });

  test("clears asks the host acted on, and stale ones", () => {
    let now = 0;
    const asks = new PlaybackAsks(() => now);
    asks.ask("louder", emma);
    asks.ask("pause", jack);
    expect(asks.resolve("louder", "quieter")).toBe(true);
    expect(asks.resolve("quieter")).toBe(false);
    expect(asks.prune()).toBe(false);
    now = ASK_LIFETIME_MS;
    expect(asks.prune()).toBe(true);
    expect(asks.list()).toEqual([]);
  });

  test("knows the kinds of ask", () => {
    expect(isAskKind("resume")).toBe(true);
    expect(isAskKind("skip")).toBe(false);
  });
});
