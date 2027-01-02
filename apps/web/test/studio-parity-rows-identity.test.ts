import { StudioDoc, type StudioView } from "@codefactory/contracts";
import { expect, it } from "vitest";
import { counted, parityRows } from "@/components/studio/parity-rows";
import { splitToCheck } from "@/components/studio/split-check";

const at = "2027-01-02T00:00:00.000Z";
const entry = (name: string, over: object = {}) => ({ name, at: [`${name}.ts:1`], ...over });

function view(asIs: unknown[], domains: unknown[], features: unknown[]): StudioView {
  return {
    doc: StudioDoc.parse({
      projectId: "p1",
      createdAt: at,
      updatedAt: at,
      domains,
      codebase: { status: "done", startedAt: at, asIs },
    }),
    legacy: { inventory: [{ module: "loans", features }] },
  } as unknown as StudioView;
}

it("draws the same job once, with a faint copy in its other area that isn't counted", () => {
  const v = view(
    [
      {
        name: "Loan credit assessment",
        capabilities: [
          entry("Run credit assessment", {
            reconciled: { group: "g", same: true },
            alsoIn: ["Credit assessment and LMI"],
          }),
        ],
      },
    ],
    [
      {
        id: "d1",
        name: "Loan credit assessment",
        capabilities: [{ id: "c1", name: "Run credit assessment" }],
      },
    ],
    [],
  );
  const rows = parityRows(v);
  expect(rows.map((r) => [r.area, r.also ?? null])).toEqual([
    ["Loan credit assessment", null],
    ["Credit assessment and LMI", "Loan credit assessment"],
  ]);
  expect(counted(rows)).toHaveLength(1);
});

it("lists unsettled old features on a capability split from others of its name", () => {
  const v = view(
    [
      {
        name: "Loan credit assessment",
        capabilities: [
          entry("Run RIDE credit assessment", { reconciled: { group: "g", same: false } }),
        ],
      },
      {
        name: "Serviceability",
        capabilities: [entry("Assess serviceability", { reconciled: { group: "g", same: false } })],
      },
    ],
    [
      {
        id: "d1",
        name: "Loan credit assessment",
        capabilities: [{ id: "c1", name: "Run RIDE credit assessment" }],
      },
      {
        id: "d2",
        name: "Serviceability",
        capabilities: [{ id: "c2", name: "Assess serviceability" }],
      },
    ],
    [
      { id: "LF-1", name: "Credit check", capabilityId: "c1", treatment: null },
      { id: "LF-2", name: "Confirmed one", capabilityId: "c1", treatment: "carry" },
    ],
  );
  expect(splitToCheck(v)).toEqual([
    {
      featureId: "LF-1",
      feature: "Credit check",
      module: "loans",
      on: "Loan credit assessment › Run RIDE credit assessment",
      others: ["Serviceability › Assess serviceability"],
    },
  ]);
});
