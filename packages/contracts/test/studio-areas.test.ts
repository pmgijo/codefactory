import { describe, expect, it } from "vitest";
import { StudioDoc, StudioParityItem, UpdateStudioAreaRequest } from "../src";

const at = "2026-12-28T06:00:00.000Z";

describe("studio areas", () => {
  it("reads a record from before areas, and round-trips one with them", () => {
    const old = StudioDoc.parse({ projectId: "p", createdAt: at, updatedAt: at });
    expect([old.outline, old.areas, old.areaWork, old.changedSystems]).toEqual([null, [], [], []]);
    const doc = StudioDoc.parse({
      ...old,
      outline: {
        status: "done",
        apps: ["apps/web"],
        code: [{ path: ".", files: 2, lines: 9 }],
        at,
      },
      areas: [{ id: "a1", kind: "area", name: "Payments", code: ["apps/web/*"] }],
      areaWork: [{ areaId: "a1", status: "done", startedAt: at, finishedAt: at }],
      changedSystems: ["Email gateway"],
    });
    expect(StudioDoc.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("keeps where each value of a set goes", () => {
    const item = {
      id: "i1",
      subject: "Status",
      kind: "enum",
      result: "different",
      legacy: null,
      current: null,
      system: "Valuer",
      contractId: "CT-1",
      values: [{ legacy: "A", current: "ACTIVE", sent: null, at: null, ok: false }],
    };
    const read = StudioParityItem.parse(item);
    expect(StudioParityItem.parse(JSON.parse(JSON.stringify(read)))).toEqual(read);
    expect(read).toMatchObject(item);
    expect(UpdateStudioAreaRequest.safeParse({ name: "" }).success).toBe(false);
  });
});
