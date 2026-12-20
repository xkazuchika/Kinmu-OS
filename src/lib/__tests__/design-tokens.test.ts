import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));

function token(name: string): string {
  const match = rootBlock.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, "i"));
  if (!match) throw new Error(`--${name} is not a six-digit hex color`);
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const [red, green, blue] = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("design tokens", () => {
  const textTokens = [
    "color-text",
    "color-text-muted",
    "color-text-subtle",
    "color-accent",
    "color-accent-hover",
    "color-danger",
    "color-danger-strong",
    "color-warning",
    "color-warning-strong",
  ];
  const backgrounds = ["color-canvas", "color-surface", "color-surface-subtle"];

  it.each(textTokens.flatMap((text) => backgrounds.map((background) => [text, background])))(
    "%s on %s reaches 4.5:1",
    (text, background) => {
      expect(contrast(token(text), token(background))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each([
    ["color-danger-strong", "color-danger-soft"],
    ["color-warning-strong", "color-warning-soft"],
    ["color-accent-hover", "color-accent-soft"],
    ["color-text", "color-success-soft"],
    ["color-surface", "color-accent"],
    ["color-code-text", "color-code-surface"],
  ])("%s on %s reaches 4.5:1", (text, background) => {
    expect(contrast(token(text), token(background))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps exceptions and actions in clearly different colors", () => {
    expect(token("color-danger")).not.toBe(token("color-accent"));
    expect(
      Math.abs(luminance(token("color-danger")) - luminance(token("color-accent"))),
    ).toBeGreaterThan(0.03);
  });

  it("serves the bundled typefaces before system fallbacks", () => {
    expect(rootBlock).toMatch(/--font-sans:\s*"BIZ UDPGothic"/);
    expect(rootBlock).toMatch(/--font-mono-digits:\s*"BIZ UDGothic"/);
  });
});
