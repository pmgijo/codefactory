// Renders the CodeFactory mark (apps/web/public/favicon.svg) into the desktop app's icons:
//   build/icon.png              1024px app icon (electron-builder derives .ico/.icns from it)
//   assets/tray.png, @2x        Windows and Linux tray icon (the full-colour mark)
//   assets/trayTemplate.png, @2x  macOS menu bar template (black on transparent)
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
/** The mark in a 32-unit box (same path as apps/web/public/favicon.svg). */
const MARK =
  "M4 27V14L5 13.44V4.5H9V11.19L12 9.5V14L20 9.5V14L28 9.5V27ZM10 17.5H12.2L17 21.25L12.2 25H10L14.8 21.25ZM18.5 23H23.5V25H18.5Z";

/** The mark on its rounded tile, inset so it sits well next to other app icons. */
const appIcon = (inset) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <g transform="translate(${inset} ${inset}) scale(${(32 - inset * 2) / 32})">
    <rect width="32" height="32" rx="7.2" fill="${BG}"/>
    <path d="${MARK}" fill="${AMBER}" fill-rule="evenodd"/>
  </g>
</svg>`;

/** The mark alone, cropped to its bounds, for small tray sizes (a tile would read as a blob at 16px). */
const glyph = (color) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 4 24 24">
  <path d="${MARK}" fill="${color}" fill-rule="evenodd"/>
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
  ["assets/trayTemplate.png", glyph("#000000"), 16],
  ["assets/trayTemplate@2x.png", glyph("#000000"), 32],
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
