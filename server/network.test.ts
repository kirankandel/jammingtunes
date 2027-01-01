import { describe, expect, test } from "bun:test";
import { networkInterfaces } from "node:os";
import { isHostRequest, isThisMachine } from "./network";

function request(headers: Record<string, string>) {
  return new Request("http://localhost:5001/api/host/invites", { method: "POST", headers });
}

describe("isHostRequest", () => {
  test("accepts the deck's own requests", () => {
    expect(isHostRequest(request({ host: "localhost:5001", origin: "http://localhost:5001" }), "127.0.0.1")).toBe(true);
    expect(isHostRequest(request({ host: "127.0.0.1:5001", origin: "http://127.0.0.1:5001" }), "127.0.0.1")).toBe(true);
    expect(isHostRequest(request({ host: "[::1]:5001", origin: "http://[::1]:5001" }), "::1")).toBe(true);
  });

  test("accepts non-browser clients on the host, which send no Origin", () => {
    expect(isHostRequest(request({ host: "localhost:5001" }), "127.0.0.1")).toBe(true);
  });

  test("rejects other devices on the network", () => {
    expect(isHostRequest(request({ host: "localhost:5001" }), "192.168.1.20")).toBe(false);
  });

  test("rejects other websites open in the host's browser (CSRF / WebSocket hijacking)", () => {
    expect(isHostRequest(request({ host: "localhost:5001", origin: "https://evil.example" }), "127.0.0.1")).toBe(false);
    expect(isHostRequest(request({ host: "localhost:5001", origin: "http://localhost:3000" }), "127.0.0.1")).toBe(false);
  });

  test("rejects DNS rebinding, where a foreign hostname resolves to 127.0.0.1", () => {
    const rebound = request({ host: "evil.example:5001", origin: "http://evil.example:5001" });
    expect(isHostRequest(rebound, "127.0.0.1")).toBe(false);
  });

  test("rejects host routes reached through the LAN address, even from the host machine", () => {
    expect(isHostRequest(request({ host: "192.168.1.138:5001" }), "127.0.0.1")).toBe(false);
  });
});

describe("isThisMachine", () => {
  test("knows this computer by loopback and by every address it has on the network", () => {
    const own = Object.values(networkInterfaces()).flatMap((entries) => entries ?? []).map((entry) => entry.address);
    for (const ip of ["127.0.0.1", "::1", ...own]) expect(isThisMachine(ip)).toBe(true);
  });

  test("doesn't mistake another device for it", () => {
    // TEST-NET-3, reserved for documentation, so no real machine has it.
    expect(isThisMachine("203.0.113.7")).toBe(false);
  });
});
