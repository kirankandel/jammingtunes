import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const css = await Bun.file(join(import.meta.dir, "../public/css/tokens.css")).text();

// WCAG AA for body text.
const MIN_CONTRAST = 4.5;
const NAME_COLOURS = [0, 1, 2, 3, 4, 5].map((tone) => `name-${tone}`);

const TEXT_ON_BACKGROUND: [background: string, text: string[]][] = [
  ["paper", ["ink", "ink-soft", "ink-faint", "signal", "right", ...NAME_COLOURS]],
  ["paper-deep", ["ink", "ink-soft", "ink-faint"]],
  ["signal", ["signal-ink"]],
];

function hexVariables(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map(([, name, hex]) => [name!, hex!.toLowerCase()]));
}

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(a: string, b: string): number {
  const [darker, lighter] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (lighter! + 0.05) / (darker! + 0.05);
}

const [lightBlock, darkBlock] = [...css.matchAll(/:root[^{]*\{([^}]*--paper:[^}]*)\}/g)].map((match) => match[1]!);
const modes = { light: hexVariables(lightBlock ?? ""), dark: hexVariables(darkBlock ?? "") };

for (const [mode, colours] of Object.entries(modes)) {
  describe(`${mode} palette`, () => {
    for (const [background, texts] of TEXT_ON_BACKGROUND) {
      for (const text of texts) {
        test(`${text} is readable on ${background}`, () => {
          expect(colours).toHaveProperty(text);
          expect(contrast(colours[text]!, colours[background]!)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        });
      }
    }
  });
}

test("dark mode uses the Ember palette", () => {
  expect(modes.dark).toMatchObject({ paper: "#171410", signal: "#ff6a45" });
});
