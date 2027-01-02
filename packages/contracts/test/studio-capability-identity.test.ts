import { describe, expect, it } from "vitest";
import {
  asIsEntryOf,
  ReconcileStudioCodebaseRequest,
  StudioAsIsCapability,
  StudioCodebase,
  splitByRole,
} from "../src";

/** A capability is a job: its code places carry roles, and a shared name's decision is kept. */

const at = "2027-01-02T00:00:00.000Z";

describe("capability identity", () => {
  it("reads an older entry as all main, and round-trips roles and a decision", () => {
    const old = StudioAsIsCapability.parse({ name: "Run credit assessment", at: ["a.ts:1"] });
    expect(old).toMatchObject({
      roles: [],
      reconciled: null,
      alsoIn: [],
      renamedFrom: null,
      inherits: null,
    });
    const entry = {
      ...old,
      at: ["apps/assessment-api/run.ts:1", "apps/web/screen.tsx:3"],
      roles: ["main", "supporting"] as const,
      reconciled: { group: "run credit assessment", same: true },
      alsoIn: ["Credit assessment and LMI"],
      renamedFrom: "Run credit assessment",
      inherits: { mapCapabilityId: "cap-run-credit" },
    };
    const codebase = StudioCodebase.parse({
      status: "done",
      startedAt: at,
      asIs: [{ name: "Loan credit assessment", capabilities: [entry] }],
    });
    expect(StudioCodebase.parse(JSON.parse(JSON.stringify(codebase)))).toEqual(codebase);
    // An unknown role reads as main.
    expect(StudioAsIsCapability.parse({ ...entry, roles: ["main", "odd"] }).roles).toEqual([
      "main",
      "main",
    ]);
    const req = {
      decisions: [
        {
          group: "run credit assessment",
          same: false,
          entries: [
            {
              area: "A",
              name: "Run credit assessment",
              newName: "Run RIDE credit assessment",
              inherits: { mapCapabilityId: "cap-run-credit" },
            },
            { area: "B", name: "Run credit assessment", newName: "Assess serviceability" },
          ],
        },
      ],
    };
    expect(ReconcileStudioCodebaseRequest.parse(req)).toEqual(req);
  });

  it("puts main code first, and never takes a different job's entry from another area", () => {
    const entry = StudioAsIsCapability.parse({
      name: "Run credit assessment",
      at: ["apps/web/screen.tsx:3", "apps/assessment-api/run.ts:1"],
      roles: ["supporting", "main"],
    });
    expect(splitByRole(["apps/web/screen.tsx:9"], entry)).toEqual({
      main: ["apps/assessment-api/run.ts:1"],
      supporting: ["apps/web/screen.tsx:9", "apps/web/screen.tsx:3"],
    });
    const asIs = [{ name: "Serviceability", capabilities: [entry] }];
    expect(asIsEntryOf(asIs, "Serviceability", "Run credit assessment")).toBe(entry);
    expect(asIsEntryOf(asIs, "Loan credit assessment", "Run credit assessment")).toBeUndefined();
    const same = { ...entry, reconciled: { group: "g", same: true } };
    expect(
      asIsEntryOf([{ name: "Serviceability", capabilities: [same] }], "Other", same.name),
    ).toBe(same);
  });
});
