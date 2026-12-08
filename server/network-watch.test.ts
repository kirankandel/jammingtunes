import { describe, expect, test } from "bun:test";
import { NetworkWatcher } from "./network-watch";

describe("NetworkWatcher", () => {
  test("stays quiet while the addresses are the same", () => {
    const changes: string[][] = [];
    const watcher = new NetworkWatcher(() => ["http://192.168.1.5:3000"], (urls) => changes.push(urls));
    expect(watcher.check()).toBe(false);
    expect(changes).toEqual([]);
  });

  test("reports a new Wi-Fi address once", () => {
    let urls = ["http://192.168.1.5:3000"];
    const changes: string[][] = [];
    const watcher = new NetworkWatcher(() => urls, (next) => changes.push(next));
    urls = ["http://10.0.0.8:3000"];
    expect(watcher.check()).toBe(true);
    expect(watcher.check()).toBe(false);
    expect(changes).toEqual([["http://10.0.0.8:3000"]]);
  });

  test("reports losing the network", () => {
    let urls = ["http://192.168.1.5:3000"];
    const changes: string[][] = [];
    const watcher = new NetworkWatcher(() => urls, (next) => changes.push(next));
    urls = [];
    watcher.check();
    expect(changes).toEqual([[]]);
  });
});
