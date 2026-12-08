import { describe, expect, test } from "bun:test";
import { buildInviteLink, inviteBaseUrl, renderQrSvg } from "./invite";

describe("buildInviteLink", () => {
  test("puts the code in the fragment so it never reaches the server", () => {
    expect(buildInviteLink("http://192.168.1.138:5001", "482913")).toBe("http://192.168.1.138:5001/#code=482913");
    expect(buildInviteLink("http://192.168.1.138:5001/", "482913")).toBe("http://192.168.1.138:5001/#code=482913");
  });

  test("adds the encoded name for personal invites", () => {
    expect(buildInviteLink("http://h:5001", "715204", "Kiran K")).toBe("http://h:5001/#code=715204&name=Kiran%20K");
  });
});

describe("inviteBaseUrl", () => {
  const lan = ["http://192.168.1.138:5001", "http://10.0.0.4:5001"];

  test("reuses the address a guest reached us at", () => {
    expect(inviteBaseUrl("192.168.1.138:5001", lan, 5001)).toBe("http://192.168.1.138:5001");
  });

  test("swaps .local names for the LAN IP, since not every phone resolves them", () => {
    expect(inviteBaseUrl("jammingtunes.local:5001", lan, 5001)).toBe("http://192.168.1.138:5001");
    expect(inviteBaseUrl("jam.local:5001", lan, 5001)).toBe("http://192.168.1.138:5001");
  });

  test("swaps localhost for the best LAN address", () => {
    for (const host of ["localhost:5001", "127.0.0.1:5001", "[::1]:5001", null]) {
      expect(inviteBaseUrl(host, lan, 5001)).toBe("http://192.168.1.138:5001");
    }
  });

  test("falls back to localhost when there is no network", () => {
    expect(inviteBaseUrl("localhost:5001", [], 5001)).toBe("http://localhost:5001");
  });
});

describe("renderQrSvg", () => {
  test("produces a square SVG with dark modules and a light background", () => {
    const svg = renderQrSvg("http://192.168.1.138:5001/#code=482913");
    const viewBox = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
    expect(viewBox?.[1]).toBe(viewBox?.[2]);
    // Version 3 (29 modules) plus a 4-module quiet zone on each side.
    expect(Number(viewBox?.[1])).toBeGreaterThanOrEqual(29 + 8);
    expect(svg).toContain('fill="#1b1a17"');
    expect(svg.match(/h1v1h-1z/g)?.length).toBeGreaterThan(100);
  });
});
