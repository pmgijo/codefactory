/**
 * Where the node view puts things, in the panel's own pixels, so nothing overlaps and every node
 * sits inside the panel. The panel's size comes in; the stage's size comes out, taller (or wider)
 * than the panel only when there are too many nodes to fit, and then the panel scrolls.
 */

export type Point = [number, number];
export interface Box {
  w: number;
  h: number;
}

export const PAD = 24;
/** A domain ring with its dots, name and count: half-width, height above and below its centre. */
const RING = { half: 82, up: 74, down: 118 };
/** A capability card, an epic card and the gap kept between cards. */
export const CAP_CARD = { w: 218, h: 112 };
export const EPIC_CARD = { w: 250, h: 104 };
const GAP = 14;
/** A small domain down the side while one is open. */
export const SIDE = { x: PAD + 48, step: 68 };

function overlaps(a: Point, b: Point, w: number, up: number, down: number): boolean {
  const dx = Math.abs(a[0] - b[0]);
  const dy = a[1] < b[1] ? b[1] - a[1] : a[1] - b[1];
  return dx < w && dy < up + down;
}

/**
 * The product in the middle, the domains on an ellipse around it; with many domains, on two
 * (alternating inner and outer). The stage grows taller, then wider, until no two touch.
 */
export function productLayout(
  box: Box,
  n: number,
): { w: number; h: number; center: Point; pos: Point[] } {
  let w = Math.max(box.w, 2 * (RING.half + PAD) + 2 * 230);
  let h = Math.max(box.h, 520);
  const place = (rings: 1 | 2) => {
    const center: Point = [w / 2, PAD + RING.up + (h - 2 * PAD - RING.up - RING.down) / 2];
    const rx = w / 2 - PAD - RING.half;
    const ry = (h - 2 * PAD - RING.up - RING.down) / 2;
    const pos = Array.from({ length: n }, (_, i): Point => {
      const a = ((-90 + (i * 360) / Math.max(1, n)) * Math.PI) / 180;
      const k = rings === 2 && i % 2 === 1 ? 0.58 : 1;
      return [center[0] + k * rx * Math.cos(a), center[1] + k * ry * Math.sin(a)];
    });
    // The product card in the middle is about 230 by 100.
    const clash =
      pos.some((p, i) =>
        pos.some((q, j) => j > i && overlaps(p, q, 2 * RING.half + 8, RING.up, RING.down + 8)),
      ) ||
      pos.some(
        (p) =>
          Math.abs(p[0] - center[0]) < RING.half + 125 &&
          Math.abs(p[1] - center[1]) < RING.up + RING.down / 2 + 60,
      );
    return { center, pos, clash };
  };
  for (let tries = 0; tries < 200; tries++) {
    for (const rings of n > 8 ? ([1, 2] as const) : ([1] as const)) {
      const got = place(rings);
      if (!got.clash || n <= 1) return { w, h, center: got.center, pos: got.pos };
    }
    if (h < 2.2 * Math.max(box.h, 520)) h += 40;
    else w += 60;
  }
  const got = place(1);
  return { w, h, center: got.center, pos: got.pos };
}

/**
 * Cards in one or more columns right of `left`, spread over the stage's height and width; one
 * column bends into an arc, as the mockup draws it. Grows the stage when they don't fit.
 */
export function cardColumns(
  box: Box,
  n: number,
  left: number,
  card: { w: number; h: number },
  minHeight = 0,
): { w: number; h: number; pos: Point[] } {
  const slotW = card.w + 2 * GAP;
  const slotH = card.h + GAP;
  const w = Math.max(box.w, left + slotW + PAD);
  const maxCols = Math.max(1, Math.floor((w - left - PAD) / slotW));
  const fitRows = Math.max(1, Math.floor((Math.max(box.h, minHeight) - 2 * PAD) / slotH));
  const cols = Math.min(maxCols, Math.max(1, Math.ceil(n / fitRows)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const h = Math.max(box.h, minHeight, rows * slotH + 2 * PAD);
  const colW = (w - left - PAD) / cols;
  const rowH = (h - 2 * PAD) / rows;
  const pos = Array.from({ length: n }, (_, i): Point => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    const inCol = col === cols - 1 ? n - col * rows : rows;
    const top = PAD + ((rows - inCol) * rowH) / 2;
    let x = left + (col + 0.5) * colW;
    if (cols === 1 && inCol > 2) {
      // Bend the column: the ends come in towards the centre, never past the column's left edge.
      const mid = (inCol - 1) / 2;
      const t = (row - mid) / mid;
      x -= Math.min(80, (colW - card.w) / 2) * t * t;
    }
    return [x, top + (row + 0.5) * rowH];
  });
  return { w, h, pos };
}

/** The other domains down the left side, evenly spaced, the stage taller when they don't fit. */
export function sideColumn(box: Box, n: number): { h: number; ys: number[] } {
  const h = Math.max(box.h, n * SIDE.step + 2 * PAD);
  const step = n <= 1 ? 0 : Math.max(SIDE.step, (h - 2 * PAD - 44) / (n - 1));
  return { h, ys: Array.from({ length: n }, (_, i) => (n === 1 ? h / 2 : PAD + 22 + i * step)) };
}

/** An epic's five story lanes across the stage right of its ring. */
export function laneLayout(
  box: Box,
  lanes: number,
  left: number,
): { w: number; x: number[]; width: number } {
  const gap = 12;
  const width = Math.max(140, Math.floor((box.w - left - PAD - gap * (lanes - 1)) / lanes));
  const w = Math.max(box.w, left + lanes * width + (lanes - 1) * gap + PAD);
  return { w, width, x: Array.from({ length: lanes }, (_, i) => left + i * (width + gap)) };
}
