import { describe, expect, test } from "bun:test";
import { formatTime } from "../public/js/format-time.js";

describe("formatTime", () => {
  test("writes minutes and two-digit seconds", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(65)).toBe("1:05");
    expect(formatTime(359.9)).toBe("5:59");
    expect(formatTime(3725)).toBe("62:05");
  });

  test("never goes below zero", () => {
    expect(formatTime(-3)).toBe("0:00");
  });
});
