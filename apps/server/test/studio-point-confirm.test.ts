import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, type StudioDoc, StudioDoc as StudioDocSchema } from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { confirmPoints } from "../src/services/studio/point-confirm";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** A part's Missing and Only-in-new points are confirmed in one call, saved ones in none. */

const at = "2026-12-31T10:00:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-confirm-"));
afterAll(() => removeTree(dir));

function setup() {
  mkdirSync(join(dir, "new"), { recursive: true });
  mkdirSync(join(dir, "old"), { recursive: true });
  writeFileSync(
    join(dir, "new", "arrears.ts"),
    "export const blockArrears = (days) => days > 30;\n",
  );
  writeFileSync(
    join(dir, "new", "income.ts"),
    "export const verifyIncome = (payslips) => payslips.length > 1;\n",
  );
  writeFileSync(join(dir, "old", "Fees.java"), "class Fees { int brokerFee() { return 100; } }\n");
  const saved: StudioDoc = StudioDocSchema.parse({ projectId: "p1", createdAt: at, updatedAt: at });
  const answers = new Map<string, unknown>();
  const store = {
    find: () => saved,
    save: (d: StudioDoc) => d,
    recordBytes: () => 0,
    workBytes: () => 0,
    answer: (_p: string, key: string) => answers.get(key) ?? null,
    keepAnswer: (_p: string, key: string, _job: string, data: unknown) => answers.set(key, data),
  } as unknown as StudioStore;
  const project = {
    id: "p1",
    kind: "local",
    path: dir,
    autonomyMode: "assisted",
  } as unknown as Project;
  const jobs: string[] = [];
  const studio = new StudioService({
    store,
    project: () => project,
    complete: async (job) => {
      jobs.push(job);
      return JSON.stringify({
        items: [
          { n: 0, found: true, same: true, at: "arrears.ts:1", says: "Blocks arrears" },
          {
            n: 1,
            found: true,
            same: false,
            at: "income.ts:1",
            says: "Checks one payslip less",
          },
          { n: 2, found: true, same: true, at: "Fees.java:1", says: "Charged a broker fee" },
        ],
      });
    },
    now: () => new Date(at),
    enabled: () => true,
  });
  return { studio, jobs };
}

describe("confirming a part's points", () => {
  it("asks once for all of them, settles one with no code without asking, and reuses the answer", async () => {
    const { studio, jobs } = setup();
    const roots = { current: join(dir, "new"), legacy: join(dir, "old") };
    const points = [
      { look: "new" as const, subject: "Block arrears", says: "blockArrears days" },
      { look: "new" as const, subject: "Verify income", says: "verifyIncome payslips" },
      { look: "old" as const, subject: "Broker fee", says: "brokerFee" },
      { look: "new" as const, subject: "Zebra", says: "quokka platypus" },
    ];
    const first = await confirmPoints(studio, "p1", roots, [], points, false);
    expect(jobs).toEqual(["studio.search.points"]);
    expect(first.answers.map((a) => a && [a.found, a.same, a.at?.path])).toEqual([
      [true, true, "arrears.ts"],
      [true, false, "income.ts"],
      [true, true, "Fees.java"],
      [false, false, undefined],
    ]);
    // The same points again: the saved answer, no new call.
    await confirmPoints(studio, "p1", roots, [], points, false);
    expect(jobs).toHaveLength(1);
  });
});
