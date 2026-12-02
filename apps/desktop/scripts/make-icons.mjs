// Renders the CodeFactory mark (apps/web/public/favicon.svg) into the desktop app's icons:
//   build/icon.png              1024px app icon (electron-builder derives .ico/.icns from it)
//   assets/tray.png, @2x        Windows and Linux tray icon (the full-colour coin)
//   assets/trayTemplate.png, @2x  macOS menu bar template (a black coin, letters cut out)
//   assets/badge.png            Windows taskbar overlay for "something is waiting"
//   assets/icon.png             256px window icon (Linux)
// Needs Playwright's Chromium (`pnpm --filter @codefactory/web exec playwright install chromium`).
// Run with `pnpm --filter @codefactory/desktop icons`; the outputs are committed.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright-core";

const root = resolve(import.meta.dirname, "..");
const BG = "#0f1115";
const AMBER = "#f59e0b";
/** The mark's letters in a 32-unit box (same as apps/web/public/favicon.svg), on an amber coin. */
const LETTERS = "M15 11.2A5.2 5.2 0 1 0 15 20.8M18.6 21V11H23.6M18.6 16H22.6";
const strokes = (color) =>
  `<path d="${LETTERS}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`;

/** The coin, inset so it sits well next to other app icons. */
const appIcon = (inset) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <g transform="translate(${inset} ${inset}) scale(${(32 - inset * 2) / 32})">
    <circle cx="16" cy="16" r="15" fill="${AMBER}"/>${strokes(BG)}
  </g>
</svg>`;

/**
 * The coin for small tray sizes, edge to edge: in colour, or (`template`) one colour with the
 * letters cut out, for the macOS menu bar.
 */
const glyph = (color, template = false) =>
  template
    ? `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <mask id="m"><rect width="32" height="32" fill="white"/>${strokes("black")}</mask>
  <circle cx="16" cy="16" r="15.5" fill="${color}" mask="url(#m)"/>
</svg>`
    : `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <circle cx="16" cy="16" r="15.5" fill="${color}"/>${strokes(BG)}
</svg>`;

const badge = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <circle cx="8" cy="8" r="7" fill="${AMBER}" stroke="${BG}" stroke-width="1.5"/>
</svg>`;

const outputs = [
  ["build/icon.png", appIcon(2.6), 1024],
  ["assets/icon.png", appIcon(1.2), 256],
  ["assets/tray.png", glyph(AMBER), 16],
  ["assets/tray@2x.png", glyph(AMBER), 32],
  ["assets/trayTemplate.png", glyph("#000000", true), 16],
  ["assets/trayTemplate@2x.png", glyph("#000000", true), 32],
  ["assets/badge.png", badge, 16],
  ["assets/badge@2x.png", badge, 32],
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const [file, svg, size] of outputs) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg.replace(
        "<svg ",
        `<svg width="${size}" height="${size}" `,
      )}</body></html>`,
    );
    const png = await page.screenshot({
      omitBackground: true,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    const out = resolve(root, file);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, png);
    console.log(`wrote ${file} (${size}px)`);
  }
} finally {
  await browser.close();
}
