import {
  type Project,
  type StudioCodebase,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
} from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  applyDecisions,
  reconcileAsIs,
  sharedNames,
} from "../src/services/studio/capability-reconcile";
import { ownRefs } from "../src/services/studio/parity-new-side";
import { seedMap } from "../src/services/studio/seed-map";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";

/** A capability is a job: same-named entries of different jobs stay apart, the same job is one. */

const at = "2027-01-02T00:00:00.000Z";
const entry = (name: string, place: string, over: object = {}) => ({
  name,
  summary: "",
  units: [place.split("/").slice(0, 2).join("/")],
  at: [`${place}:1`],
  roles: [],
  unfinished: [],
  reconciled: null,
  alsoIn: [],
  ...over,
});
const asIs = (): StudioCodebase["asIs"] => [
  {
    name: "Loan credit assessment",
    capabilities: [entry("Run credit assessment", "apps/assessment-api/run.ts")],
  },
  {
    name: "Serviceability",
    capabilities: [entry("Run credit assessment", "apps/serviceability-api/assess.ts")],
  },
];
const doc = (codeAsIs: StudioCodebase["asIs"]) =>
  StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    evidence: codeAsIs.flatMap((a) =>
      a.capabilities.flatMap((c) =>
        c.at.map((loc) => ({
          id: `ev-${loc}`,
          sourceId: "code",
          location: loc,
          claim: c.name,
          at,
        })),
      ),
    ),
    codebase: { status: "done", startedAt: at, asIs: codeAsIs },
  });

const different = {
  group: "run credit assessment",
  same: false,
  entries: [
    {
      area: "Loan credit assessment",
      name: "Run credit assessment",
      newName: "Run RIDE credit assessment",
    },
    { area: "Serviceability", name: "Run credit assessment", newName: "Assess serviceability" },
  ],
};
const same = {
  group: "run credit assessment",
  same: true,
  entries: different.entries.map(({ area, name }) => ({ area, name })),
};

describe("telling apart capabilities that share a name", () => {
  it("applies decisions by hand: same keeps one with alsoIn, different renames, twice is a no-op", () => {
    const split = applyDecisions(asIs(), [different]);
    expect(split.map((d) => d.capabilities.map((c) => c.name))).toEqual([
      ["Run RIDE credit assessment"],
      ["Assess serviceability"],
    ]);
    expect(applyDecisions(split, [different])).toEqual(split);
    const one = applyDecisions(asIs(), [same]);
    const kept = one.flatMap((d) => d.capabilities);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.alsoIn).toHaveLength(1);
    expect(kept[0]?.at).toHaveLength(2);
    expect(applyDecisions(one, [same])).toEqual(one);
    // An entry the read doesn't have is refused, and nothing changes.
    const before = asIs();
    expect(() =>
      applyDecisions(before, [
        same,
        { ...same, entries: [{ area: "Nowhere", name: "Run credit assessment" }] },
      ]),
    ).toThrow(/No "Run credit assessment" in "Nowhere"/);
    expect(before).toEqual(asIs());
    expect(() =>
      applyDecisions(asIs(), [
        {
          ...different,
          entries: different.entries.map((e) => ({ ...e, newName: "Same name" })),
        },
      ]),
    ).toThrow(/its own new name/);
  });

  it("asks a scripted model once per group and keeps what it decided", async () => {
    let saved = doc([]);
    const prompts: string[] = [];
    const studio = new StudioService({
      store: new Proxy(
        {
          find: () => saved,
          save: (d: StudioDoc) => {
            saved = d;
            return d;
          },
          answer: () => undefined,
        } as Record<string, unknown>,
        { get: (t, k: string) => t[k] ?? (() => 0) },
      ) as unknown as StudioStore,
      project: () => ({ id: "p1", kind: "local", path: "/tmp" }) as unknown as Project,
      complete: async (_job: string, _system: string, prompt: string) => {
        prompts.push(prompt);
        return JSON.stringify({
          groups: [
            { n: 1, same: false, names: ["Run RIDE credit assessment", "Assess serviceability"] },
          ],
        });
      },
      enabled: () => true,
    } as never);
    expect(sharedNames(asIs())).toHaveLength(1);
    const steps: string[] = [];
    const out = await reconcileAsIs(
      studio,
      "p1",
      asIs(),
      () => {},
      (s) => steps.push(s),
    );
    expect(out.flatMap((d) => d.capabilities.map((c) => c.name))).toEqual([
      "Run RIDE credit assessment",
      "Assess serviceability",
    ]);
    expect(steps.at(-1)).toBe("Telling apart capabilities that share a name: 1 of 1");
    // Decided: a second pass asks nothing.
    await reconcileAsIs(
      studio,
      "p1",
      out,
      () => {},
      () => {},
    );
    expect(prompts).toHaveLength(1);
  });
});

describe("putting the read on the map", () => {
  it("keeps different jobs of one name apart, each with its own evidence", () => {
    const d = doc(applyDecisions(asIs(), [different]));
    const caps = seedMap(d).flatMap((x) => x.capabilities);
    expect(caps.map((c) => [c.name, c.evidence])).toEqual([
      ["Run RIDE credit assessment", ["ev-apps/assessment-api/run.ts:1"]],
      ["Assess serviceability", ["ev-apps/serviceability-api/assess.ts:1"]],
    ]);
  });

  it("without a decision, a same-named entry of another area is a capability of its own", () => {
    const caps = seedMap(doc(asIs())).flatMap((x) => x.capabilities);
    expect(caps).toHaveLength(2);
    expect(caps.map((c) => c.evidence)).toEqual([
      ["ev-apps/assessment-api/run.ts:1"],
      ["ev-apps/serviceability-api/assess.ts:1"],
    ]);
  });

  it("makes the same job one capability with its evidence merged, its main code first", () => {
    const joined = asIs().map((a, i) => ({
      ...a,
      capabilities: a.capabilities.map((c) =>
        i === 0
          ? {
              ...c,
              at: ["apps/web/screen.tsx:1", ...c.at],
              roles: ["supporting" as const, "main" as const],
            }
          : c,
      ),
    }));
    const d = doc(applyDecisions(joined, [same]));
    const domains = seedMap(d);
    const caps = domains.flatMap((x) => x.capabilities);
    expect(caps).toHaveLength(1);
    const cap = caps[0];
    expect(cap?.evidence).toHaveLength(3);
    const refs = ownRefs({ ...d, domains }, cap as NonNullable<typeof cap>);
    expect(refs.at(-1)).toBe("apps/web/screen.tsx:1");
  });
});
