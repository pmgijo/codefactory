import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Project,
  StudioChange,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  type StudioScan,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { seedMap } from "../src/services/studio/seed-map";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { checkCode } from "../src/services/studio/synth-check";
import { removeTree } from "./support/remove-tree";

/** "Built" from the code, checked against the vision and confirmed by the person. */

const at = "2026-12-28T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-studio-built-"));
mkdirSync(join(dir, ".codefactory"));
writeFileSync(
  join(dir, ".codefactory", "VISION.md"),
  "# Vision\n\nBrokers book valuations online.\n\n## Goals\n\n- Book site visits online, with a slot picker\n",
);
mkdirSync(join(dir, "app"));
writeFileSync(join(dir, "app", "visits.ts"), "export const bookVisit = (note: string) => note;\n");
afterAll(() => removeTree(dir));

const cap = (id: string, name: string) => ({
  id,
  name,
  state: "built" as const,
  evidence: [`ev-${id}`],
});

/** `verdicts` are what reading the files says, by capability name. */
function setup(targets: Record<string, string | null>, verdicts: Record<string, object>) {
  const asked: { job: string; prompt: string }[] = [];
  // The map saved in the repository by the test before would come back.
  rmSync(join(dir, ".codefactory", "studio"), { recursive: true, force: true });
  let saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    evidence: [
      {
        id: "ev-c1",
        sourceId: "code",
        location: "app/visits.ts:10",
        claim: "Books a visit by phone note",
        at,
      },
      { id: "ev-c2", sourceId: "code", location: "app/fees.ts:4", claim: "Works out the fee", at },
    ],
    domains: [
      { id: "d1", name: "Valuation", capabilities: [cap("c1", "Site visit"), cap("c2", "Fees")] },
    ],
  });
  const store = {
    find: () => saved,
    save: (doc: StudioDoc) => {
      saved = StudioDocSchema.parse(doc);
      return saved;
    },
    recordBytes: () => 0,
    workBytes: () => 0,
    answer: () => null,
    keepAnswer: () => {},
  } as unknown as StudioStore;
  const project = {
    id: "p1",
    kind: "local",
    path: dir,
    visionPath: ".codefactory/VISION.md",
    autonomyMode: "assisted",
  } as unknown as Project;
  const studio = new StudioService({
    store,
    project: () => project,
    complete: async (job, _system, prompt) => {
      asked.push({ job, prompt });
      if (job === "studio.built-check")
        return JSON.stringify({
          items: Object.entries(targets).map(([id, target]) => ({ id, target })),
        });
      if (job === "studio.verify.pick")
        return JSON.stringify({ items: [{ id: "c1", files: ["app/visits.ts"] }] });
      const name = Object.keys(verdicts).find((n) => prompt.includes(`\n${n}: `));
      return name ? JSON.stringify(verdicts[name]) : null;
    },
    now: () => new Date(at),
    enabled: () => true,
  });
  return { studio, asked, doc: () => saved };
}

const capOf = (doc: StudioDoc, id: string) =>
  doc.domains.flatMap((d) => d.capabilities).find((c) => c.id === id);

describe("Product Studio's built check", () => {
  it("turns a capability short of the vision into a gap to decide, and leaves one that meets it", async () => {
    const { studio, doc, asked } = setup(
      { c1: "Brokers book a site visit online and pick a slot", c2: null },
      {
        "Site visit": {
          state: "partial",
          line: "Visits are booked by a phone note; there is no online booking",
        },
        Fees: { state: "built" },
      },
    );
    studio.view("p1");
    await vi.waitFor(() => {
      for (const id of ["c1", "c2"]) expect(capOf(doc(), id)?.builtCheck).not.toBeNull();
    });
    // It judged from the file itself.
    const read = asked.filter((x) => x.job === "studio.verify");
    expect(read.find((x) => x.prompt.includes("Site visit:"))?.prompt).toContain(
      "export const bookVisit",
    );
    expect(capOf(doc(), "c1")).toMatchObject({
      state: "partial",
      target: "Brokers book a site visit online and pick a slot",
      gap: { line: "Visits are booked by a phone note; there is no online booking" },
    });
    expect(capOf(doc(), "c2")).toMatchObject({ state: "built", builtCheck: { verdict: "meets" } });
    const work = doc().changes.find((c) => c.id === "built-check:c1");
    expect(work).toMatchObject({ op: "add-epic", status: "pending", capabilityId: "c1" });

    // The code calling it built again on the next run doesn't undo the check.
    expect(capOf({ ...doc(), domains: seedMap(doc()) }, "c1")?.state).toBe("partial");

    // The person says it is built after all: the gap and its work go.
    studio.built.confirm("p1", { capabilityIds: ["c1"], answer: "yes" });
    expect(capOf(doc(), "c1")).toMatchObject({ state: "built", gap: null, confirmed: "yes" });
    expect(doc().changes.some((c) => c.id === "built-check:c1")).toBe(false);

    // And says the other one isn't: it turns partly built, with its work to decide.
    studio.built.confirm("p1", { capabilityIds: ["c2"], answer: "no" });
    expect(capOf(doc(), "c2")).toMatchObject({ state: "partial", confirmed: "no" });
    expect(doc().changes.find((c) => c.id === "built-check:c2")?.status).toBe("pending");
  });

  it("reads the files for what the vision doesn't mention, too", async () => {
    const line = "Fees are worked out, but the button to unpublish them fails";
    const { studio, doc } = setup({ c2: null }, { Fees: { state: "partial", line } });
    await studio.built.settle("p1", { only: new Set(["c2"]) });
    expect(capOf(doc(), "c2")).toMatchObject({
      state: "partial",
      gap: { line },
      builtCheck: { verdict: "short" },
    });
  });

  it("calls a capability with only stubs not built, by the stricter rule", async () => {
    const line = "Only a placeholder page; nothing saves or sends a fee";
    const { studio, doc, asked } = setup({ c2: null }, { Fees: { state: "missing", line } });
    await studio.built.settle("p1", { only: new Set(["c2"]) });
    expect(capOf(doc(), "c2")).toMatchObject({
      state: "missing",
      builtCheck: { verdict: "short" },
    });
    expect(asked.find((x) => x.job === "studio.verify")?.prompt).toContain(
      "Built means every part it is asked to do has working code behind it",
    );
    // A read calling it partly built again doesn't undo the check.
    expect(capOf({ ...doc(), domains: seedMap(doc()) }, "c2")?.state).toBe("missing");
  });

  it("keeps what the files don't settle as built, and says so", async () => {
    const unsure = { state: "unsure", line: "The booking page isn't in the files" };
    const { studio, doc } = setup({ c1: "Book online", c2: null }, { "Site visit": unsure });
    await studio.built.settle("p1", {});
    expect(capOf(doc(), "c1")).toMatchObject({
      state: "built",
      gap: null,
      builtCheck: { verdict: "unsure", why: "The booking page isn't in the files" },
    });
    expect(doc().changes).toEqual([]);
  });

  it("checks again what an earlier check found short, and takes its work back", async () => {
    const { studio, doc } = setup({ c1: "Book online" }, { "Site visit": { state: "built" } });
    const why = "No page says so";
    studio.update("p1", (d) => ({
      ...d,
      domains: d.domains.map((x) => ({
        ...x,
        capabilities: x.capabilities.map((c) =>
          c.id === "c1"
            ? {
                ...c,
                state: "partial" as const,
                gap: { impact: "medium" as const, line: why, goalId: null },
                builtCheck: { verdict: "short" as const, why, basis: "old", at },
              }
            : c,
        ),
      })),
      changes: [
        StudioChange.parse({
          id: "built-check:c1",
          runId: "built-check:",
          op: "add-epic",
          domain: "Valuation",
          capabilityId: "c1",
          title: "Say so",
        }),
      ],
    }));
    await studio.built.settle("p1", { only: new Set(["c1"]) });
    expect(capOf(doc(), "c1")).toMatchObject({ state: "built", gap: null });
    expect(doc().changes).toEqual([]);
  });

  it("judges a gap against its goal, and settles what the files show is built", async () => {
    const { studio, doc, asked } = setup({}, { "Site visit": { state: "built" } });
    const visit = capOf(doc(), "c1");
    if (!visit) throw new Error("no capability");
    const claimed = {
      ...visit,
      state: "partial" as const,
      gap: { impact: "high" as const, line: "No slot picker", goalId: "g1" },
    };
    let run = {
      checkpoint: {
        proposed: [{ id: "d1", name: "Valuation", summary: "", capabilities: [claimed] }],
        checks: ["c1"],
        checked: [],
        unsure: [],
        turns: {},
      },
    } as unknown as StudioScan;
    const handle = {
      projectId: "p1",
      runId: "r1",
      edit: (change: (s: StudioScan) => StudioScan) => {
        run = change(run);
      },
      step: () => {},
      stillRunning: () => true,
      checkpoint: () => run.checkpoint,
    };
    const log = { turn: () => {}, usage: () => {} };
    if (!run.checkpoint) throw new Error("no checkpoint");
    const done = await checkCode(studio, handle, log, run.checkpoint);
    expect(asked.find((a) => a.job === "studio.verify")?.prompt).toContain(
      "The vision asks: Book site visits online, with a slot picker",
    );
    expect(done?.targets).toEqual([]);
    expect(capOf(doc(), "c1")).toMatchObject({ state: "built", builtCheck: { verdict: "meets" } });
    // So reading the view afterwards doesn't check it a second time.
    const before = asked.length;
    await studio.built.settle("p1", { only: new Set(["c1"]) });
    expect(asked).toHaveLength(before);
  });
});
