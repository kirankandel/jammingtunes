import { describe, expect, test } from "bun:test";
import { sinkingFrames, symbioteFrames } from "../public/js/symbiote.js";

// A fixed sequence, so a failure can be repeated.
function seeded(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

const screen = { x: 1300, y: 40, rim: 21, width: 1440, height: 900 };
const pointsOf = (clipPath: string) =>
  [...clipPath.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }));

function contains(polygon: { x: number; y: number }[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

describe("symbioteFrames", () => {
  const frames = symbioteFrames({ ...screen, random: seeded(7) });

  test("starts as the edge of the hole", () => {
    for (const point of pointsOf(frames[0]!)) expect(Math.hypot(point.x - screen.x, point.y - screen.y)).toBeCloseTo(screen.rim, 0);
  });

  test("ends covering every corner, whatever shape it takes and wherever the switch is", () => {
    for (let seed = 1; seed <= 50; seed++) {
      for (const [x, y] of [[1300, 40], [720, 450], [20, 880]] as const) {
        const last = pointsOf(symbioteFrames({ ...screen, x, y, random: seeded(seed) }).at(-1)!);
        for (const [cornerX, cornerY] of [[1, 1], [1439, 1], [1, 899], [1439, 899]] as const)
          expect(contains(last, cornerX, cornerY)).toBe(true);
      }
    }
  });

  test("keeps the same number of points in every frame, so the browser can animate between them", () => {
    expect(new Set(frames.map((path) => pointsOf(path).length)).size).toBe(1);
  });

  test("reaches out unevenly rather than as a circle", () => {
    const distances = pointsOf(frames[6]!).map((point) => Math.hypot(point.x - screen.x, point.y - screen.y));
    expect(Math.max(...distances)).toBeGreaterThan(Math.min(...distances) * 1.8);
  });
});

describe("sinkingFrames", () => {
  const reachOf = (path: string, y = 22) => pointsOf(path).map((point) => Math.hypot(point.x - 22, point.y - y));

  test("fills the hole at first and is gone at the end, whatever shape it takes", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const frames = sinkingFrames(seeded(seed));
      expect(Math.min(...reachOf(frames[0]!))).toBeGreaterThanOrEqual(22);
      expect(Math.max(...reachOf(frames.at(-1)!, 27))).toBeLessThan(0.5);
    }
  });

  test("still grips the rim while its body sinks", () => {
    const halfway = reachOf(sinkingFrames(seeded(7))[10]!);
    expect(Math.max(...halfway)).toBeGreaterThan(20);
    expect(Math.min(...halfway)).toBeLessThan(14);
  });

  test("keeps the same number of points in every frame", () => {
    expect(new Set(sinkingFrames(seeded(7)).map((path) => pointsOf(path).length)).size).toBe(1);
  });
});
