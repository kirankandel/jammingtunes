import { describe, expect, test } from "bun:test";
import { REMEMBER_FOR_MS, RememberedDevices } from "./remembered-devices";

function setup() {
  let now = 1_000_000;
  const devices = new RememberedDevices(() => now);
  return { devices, advance: (ms: number) => (now += ms) };
}

describe("RememberedDevices", () => {
  test("a remembered device is found by its key, and only by its key", () => {
    const { devices } = setup();
    const key = devices.remember("seat-emma", "Emma");
    expect(devices.find(key)).toMatchObject({ seatId: "seat-emma", name: "Emma" });
    expect(devices.find("someone-elses-key")).toBeNull();
    expect(devices.find(undefined)).toBeNull();
  });

  test("keeps the browser's existing key when it's still known", () => {
    const { devices } = setup();
    const key = devices.remember("seat-emma", "Emma");
    expect(devices.remember("seat-emma", "Emma", key)).toBe(key);
    expect(devices.remember("seat-emma", "Emma", "unknown-key")).not.toBe("unknown-key");
  });

  test("forgets a device that hasn't been used for 30 days", () => {
    const { devices, advance } = setup();
    const key = devices.remember("seat-emma", "Emma");
    advance(REMEMBER_FOR_MS + 1);
    expect(devices.find(key)).toBeNull();
  });

  test("forgetting a seat forgets all of that person's devices, and nobody else's", () => {
    const { devices } = setup();
    const phone = devices.remember("seat-emma", "Emma");
    const laptop = devices.remember("seat-emma", "Emma");
    const jack = devices.remember("seat-jack", "Jack");
    expect(devices.forgetSeat("seat-emma")).toBe(true);
    expect(devices.find(phone)).toBeNull();
    expect(devices.find(laptop)).toBeNull();
    expect(devices.find(jack)).not.toBeNull();
    expect(devices.forgetSeat("seat-emma")).toBe(false);
  });

  test("a rename carries over, and devices survive a save and restore", () => {
    const { devices } = setup();
    const key = devices.remember("seat-emma", "Emma");
    devices.rename("seat-emma", "Em");
    const restored = new RememberedDevices(() => 1_000_000);
    restored.restore(devices.toSnapshot());
    expect(restored.find(key)?.name).toBe("Em");
    expect(JSON.stringify(devices.toSnapshot())).not.toContain(key);
  });
});
