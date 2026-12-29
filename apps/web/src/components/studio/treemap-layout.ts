/**
 * Squarified treemap layout: boxes whose areas are proportional to their values and whose sides
 * stay as close to square as the values allow, so small items are still big enough to point at.
 * Rows are laid along the shorter side of what is left, each row kept while adding the next item
 * doesn't make its worst box any longer and thinner.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed<T> extends Rect {
  item: T;
}

/** How far a row's boxes are from square: the longest side over the shortest, at worst. */
function worst(row: number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  if (sum <= 0 || side <= 0) return Number.POSITIVE_INFINITY;
  const max = Math.max(...row);
  const min = Math.min(...row);
  const s2 = side * side;
  return Math.max((s2 * max) / (sum * sum), (sum * sum) / (s2 * min));
}

export function squarify<T>(items: T[], value: (item: T) => number, rect: Rect): Placed<T>[] {
  const list = items
    .map((item) => ({ item, v: Math.max(0, value(item)) }))
    .filter((e) => e.v > 0)
    .sort((a, b) => b.v - a.v);
  const total = list.reduce((a, e) => a + e.v, 0);
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) return [];
  // Values as areas of the rectangle.
  const scale = (rect.w * rect.h) / total;
  const areas = list.map((e) => ({ item: e.item, a: e.v * scale }));
  const out: Placed<T>[] = [];
  let free = { ...rect };
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(free.w, free.h);
    const row: typeof areas = [];
    while (i < areas.length) {
      const next = areas[i];
      if (!next) break;
      const sizes = row.map((r) => r.a);
      if (row.length > 0 && worst([...sizes, next.a], side) > worst(sizes, side)) break;
      row.push(next);
      i++;
    }
    const sum = row.reduce((a, r) => a + r.a, 0);
    if (free.w >= free.h) {
      // A column on the left, as wide as the row needs.
      const w = Math.min(free.w, sum / free.h);
      let y = free.y;
      for (const r of row) {
        const h = r.a / w;
        out.push({ item: r.item, x: free.x, y, w, h });
        y += h;
      }
      free = { x: free.x + w, y: free.y, w: free.w - w, h: free.h };
    } else {
      // A row along the top.
      const h = Math.min(free.h, sum / free.w);
      let x = free.x;
      for (const r of row) {
        const w = r.a / h;
        out.push({ item: r.item, x, y: free.y, w, h });
        x += w;
      }
      free = { x: free.x, y: free.y + h, w: free.w, h: free.h - h };
    }
  }
  return out;
}
