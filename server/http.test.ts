import { describe, expect, test } from "bun:test";
import { handleMe, seatCookie } from "./http";

const session = { seatId: "s1", tokenHash: "hash-of-tok123", name: "Kiran", ip: "10.0.0.2", joinedAt: 0, lastSeenAt: 0 };

describe("seat cookie", () => {
  test("survives closing the browser for 12 hours and stays out of reach of scripts and other sites", () => {
    const cookie = seatCookie("tok123");
    expect(cookie).toStartWith("jt_seat=tok123;");
    expect(cookie).toContain("Max-Age=43200");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });

  test("is renewed whenever a seated guest checks in", () => {
    const response = handleMe(session, "tok123");
    expect(response.headers.get("set-cookie")).toBe(seatCookie("tok123"));
  });

  test("is not set for someone without a seat", () => {
    const response = handleMe(null, "stale-token");
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
