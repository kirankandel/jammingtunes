import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "./static";

const PUBLIC_DIR = join(import.meta.dir, "../public");
const tokens = await Bun.file(join(PUBLIC_DIR, "css/tokens.css")).text();
const fontUrls = [...tokens.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]!);

describe("fonts", () => {
  test("Righteous and three weights of Poppins are declared, each in two character sets", () => {
    expect(fontUrls).toHaveLength(8);
  });

  test("every declared font is served by the app itself", async () => {
    for (const url of fontUrls) {
      expect(url).toStartWith("/fonts/");
      const response = await serveStatic(url);
      expect(response?.headers.get("Content-Type")).toBe("font/woff2");
      const signature = new TextDecoder().decode((await response!.arrayBuffer()).slice(0, 4));
      expect(signature).toBe("wOF2");
    }
  });

  // Rooms can run without internet, and guests' visits shouldn't be reported to Google.
  test("no page loads fonts from Google", async () => {
    const files = await readdir(PUBLIC_DIR, { recursive: true });
    for (const file of files.filter((name) => /\.(html|css|js)$/.test(name))) {
      expect(await Bun.file(join(PUBLIC_DIR, file)).text()).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    }
  });
});
