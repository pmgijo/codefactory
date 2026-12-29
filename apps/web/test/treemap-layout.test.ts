import { describe, expect, it } from "vitest";
import { squarify } from "../src/components/studio/treemap-layout";

describe("squarified treemap", () => {
  it("fills the rectangle with boxes sized by value, none overlapping", () => {
    const values = [6, 6, 4, 3, 2, 2, 1];
    const boxes = squarify(values, (v) => v, { x: 0, y: 0, w: 600, h: 400 });
    expect(boxes).toHaveLength(values.length);
    const area = boxes.reduce((a, b) => a + b.w * b.h, 0);
    expect(area).toBeCloseTo(600 * 400, 3);
    for (const b of boxes) {
      expect(b.w * b.h).toBeCloseTo((b.item / 24) * 600 * 400, 3);
      expect(b.x).toBeGreaterThanOrEqual(-1e-6);
      expect(b.x + b.w).toBeLessThanOrEqual(600 + 1e-6);
      expect(b.y + b.h).toBeLessThanOrEqual(400 + 1e-6);
    }
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1)) {
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(overlapX > 1e-6 && overlapY > 1e-6).toBe(false);
      }
  });

  it("keeps boxes close to square and leaves out what has no value", () => {
    const boxes = squarify([1, 1, 1, 1, 0], (v) => v, { x: 0, y: 0, w: 200, h: 200 });
    expect(boxes).toHaveLength(4);
    for (const b of boxes) expect(Math.max(b.w / b.h, b.h / b.w)).toBeLessThan(1.01);
  });
});
