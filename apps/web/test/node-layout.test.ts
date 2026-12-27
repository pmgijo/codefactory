import { describe, expect, it } from "vitest";
import {
  CAP_CARD,
  cardColumns,
  laneLayout,
  PAD,
  productLayout,
  sideColumn,
} from "../src/components/studio/node-layout";

describe("node layout", () => {
  it("keeps every domain apart and inside the stage", () => {
    for (const n of [3, 8, 14, 24]) {
      const { w, h, pos } = productLayout({ w: 860, h: 600 }, n);
      expect(pos).toHaveLength(n);
      for (const [x, y] of pos) {
        expect(x - 82).toBeGreaterThanOrEqual(PAD - 1);
        expect(x + 82).toBeLessThanOrEqual(w - PAD + 1);
        expect(y - 74).toBeGreaterThanOrEqual(PAD - 1);
        expect(y + 118).toBeLessThanOrEqual(h - PAD + 1);
      }
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const a = pos[i] ?? [0, 0];
          const b = pos[j] ?? [0, 0];
          const apart = Math.abs(a[0] - b[0]) >= 164 || Math.abs(a[1] - b[1]) >= 192;
          expect(apart).toBe(true);
        }
    }
  });

  it("puts cards in columns that never overlap and stay inside", () => {
    for (const n of [1, 6, 20, 60]) {
      const { w, h, pos } = cardColumns({ w: 860, h: 560 }, n, 400, CAP_CARD);
      for (const [x, y] of pos) {
        expect(x - CAP_CARD.w / 2).toBeGreaterThanOrEqual(400 - 81);
        expect(x + CAP_CARD.w / 2).toBeLessThanOrEqual(w - PAD + 1);
        expect(y - CAP_CARD.h / 2).toBeGreaterThanOrEqual(PAD - 1);
        expect(y + CAP_CARD.h / 2).toBeLessThanOrEqual(h - PAD + 1);
      }
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const a = pos[i] ?? [0, 0];
          const b = pos[j] ?? [0, 0];
          const apart = Math.abs(a[0] - b[0]) >= CAP_CARD.w || Math.abs(a[1] - b[1]) >= CAP_CARD.h;
          expect(apart).toBe(true);
        }
    }
  });

  it("spaces the side domains and the lanes", () => {
    const side = sideColumn({ w: 860, h: 560 }, 12);
    const gaps = side.ys.slice(1).map((y, i) => y - (side.ys[i] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(68);
    expect((side.ys.at(-1) ?? 0) + 40).toBeLessThanOrEqual(side.h);
    const lanes = laneLayout({ w: 700, h: 560 }, 5, 194);
    expect(lanes.width).toBeGreaterThanOrEqual(140);
    expect((lanes.x.at(-1) ?? 0) + lanes.width).toBeLessThanOrEqual(lanes.w - PAD);
  });
});
