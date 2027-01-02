import { StudioDoc, type StudioParityItem, type StudioView } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { areaRows, differencesByType, systemsCalled } from "../src/components/studio/area-rows";

const at = "2026-12-28T06:00:00.000Z";
const point = (p: Partial<StudioParityItem>) =>
  ({ kind: "rule", result: "different", contractId: "", ...p }) as StudioParityItem;

describe("the areas list", () => {
  it("counts each difference once, under its type", () => {
    const got = differencesByType([
      point({}),
      point({ kind: "enum" }),
      point({ kind: "enum", contractId: "CT-1" }),
      point({ kind: "field", contractId: "CT-1", result: "missing" }),
      point({ kind: "navigation", result: "matches" }),
      point({ kind: "calculation", result: "only-new" }),
    ]);
    expect(got).toEqual([
      { label: "calls to other systems", count: 2 },
      { label: "values", count: 1 },
      { label: "business rules", count: 1 },
    ]);
  });

  it("says how each area stands, and how much code it is", () => {
    const doc = StudioDoc.parse({
      projectId: "p",
      createdAt: at,
      updatedAt: at,
      outline: {
        status: "done",
        code: [
          { path: "apps/web/pay/*", files: 2, lines: 5 },
          { path: "apps/web/payroll", files: 9, lines: 5 },
        ],
        at,
      },
      areas: [
        { id: "a", kind: "area", name: "Payments", code: ["apps/web/pay"] },
        { id: "b", kind: "area", name: "People", code: ["apps/web/payroll"] },
        { id: "c", kind: "app", name: "apps/web", code: ["apps/web"] },
      ],
      areaWork: [{ areaId: "b", status: "reading", step: "Reading", startedAt: at }],
    });
    const rows = areaRows({ doc } as unknown as StudioView, "area");
    expect(rows.map((r) => [r.area.name, r.state, r.files, r.line])).toEqual([
      ["Payments", "todo", 2, ""],
      ["People", "now", 9, "Reading"],
    ]);
    expect(areaRows({ doc } as unknown as StudioView, "app")[0]?.files).toBe(11);
  });

  it("lists each system once, whatever the case it was written in", () => {
    const view = {
      doc: { changedSystems: ["valuer"] },
      legacy: {
        inventory: [
          {
            contracts: [
              { system: "Valuer", target: "POST /a" },
              { system: "valuer", target: "GET /b" },
            ],
          },
          { contracts: [{ system: "", name: "Send email", target: "" }] },
        ],
      },
    } as unknown as StudioView;
    expect(systemsCalled(view)).toEqual([
      { name: "Send email", calls: ["Send email"], changed: false, state: "same", decided: false },
      {
        name: "Valuer",
        calls: ["POST /a", "GET /b"],
        changed: true,
        state: "changed",
        decided: true,
      },
    ]);
  });
});
