import { describe, expect, test } from "bun:test";
import { DEFAULT_PORT, parseCli } from "./cli";

describe("parseCli", () => {
  test("defaults: port 5001, may move if busy, opens the browser", () => {
    expect(parseCli([], {})).toEqual({ ok: true, options: { port: DEFAULT_PORT, portIsExplicit: false, openBrowser: true } });
  });

  test("--port wins over PORT, and either makes the port explicit", () => {
    expect(parseCli(["--port", "6000"], { PORT: "7000" })).toMatchObject({ ok: true, options: { port: 6000, portIsExplicit: true } });
    expect(parseCli([], { PORT: "7000" })).toMatchObject({ ok: true, options: { port: 7000, portIsExplicit: true } });
  });

  test("--no-open", () => {
    expect(parseCli(["--no-open"], {})).toMatchObject({ ok: true, options: { openBrowser: false } });
  });

  test("rejects bad ports and unknown flags with help; --help exits cleanly", () => {
    expect(parseCli(["--port", "99999"], {})).toMatchObject({ ok: false, exitCode: 2 });
    expect(parseCli(["--port", "abc"], {})).toMatchObject({ ok: false, exitCode: 2 });
    expect(parseCli(["--bogus"], {})).toMatchObject({ ok: false, exitCode: 2 });
    expect(parseCli(["-h"], {})).toMatchObject({ ok: false, exitCode: 0 });
  });
});
