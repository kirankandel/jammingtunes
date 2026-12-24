import { describe, expect, test } from "bun:test";
import { serveStatic } from "./static";

describe("serveStatic", () => {
  test("serves the dark mode switch from its package, as a script", async () => {
    const response = await serveStatic("/vendor/manhole-toggle.js");
    expect(response?.headers.get("content-type")).toContain("javascript");
    expect(await response?.text()).toContain('"manhole-toggle"');
  });

  test("serves nothing else from node_modules", async () => {
    expect(await serveStatic("/vendor/qrcode-generator.js")).toBeNull();
    expect(await serveStatic("/../node_modules/manhole-toggle/package.json")).toBeNull();
  });
});
