import { describe, expect, test } from "bun:test";
import { readInitialData } from "./youtube-page";

describe("readInitialData", () => {
  test("reads both of the layouts YouTube serves", () => {
    expect(readInitialData(`<script nonce="x">var ytInitialData = {"a":1};</script>`)).toEqual({ a: 1 });
    expect(readInitialData(`<script id="yt-initial-data" type="application/json" nonce="x">{"a":1}</script><script>b()</script>`)).toEqual({ a: 1 });
  });

  test("returns null when the data is missing or broken", () => {
    expect(readInitialData("<html>Before you continue</html>")).toBeNull();
    expect(readInitialData(`<script id="yt-initial-data">{"a":}</script>`)).toBeNull();
  });
});
