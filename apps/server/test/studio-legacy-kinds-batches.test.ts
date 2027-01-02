import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it } from "vitest";
import { readInventory, writeModule } from "../src/services/studio/legacy-files";
import { tagRuleKinds } from "../src/services/studio/legacy-kinds";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Sorting the old rules saves each batch as it is answered, and tells how far it has got. */

const at = "2027-01-02T06:51:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-kinds-batches-"));
afterAll(() => removeTree(dir));

// 130 rules of one module: three batches of at most 60, asked side by side.
const rules = Array.from({ length: 130 }, (_, i) => ({
  id: `BR-${i + 1}`,
  statement: `A loan rule number ${i + 1} decides the limit`,
  code: { path: "src/Loans.java", line: i + 1 },
}));
writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "loans",
    code: "LOANS",
    scannedAt: at,
    features: [{ id: "LF-1", name: "Loan limits", capabilityId: "cap", rules }],
  }),
);

const kinds = () => (readInventory(dir)[0]?.features[0]?.rules ?? []).map((r) => r.kind ?? null);

function studio(answer: (prompt: string, n: number) => Promise<string>) {
  let saved: StudioDoc = StudioDocSchema.parse({ projectId: "p1", createdAt: at, updatedAt: at });
  let calls = 0;
  const service = new StudioService({
    store: {
      find: () => saved,
      save: (d: StudioDoc) => {
        saved = d;
        return d;
      },
      answer: () => undefined,
      keepAnswer: () => {},
    } as unknown as StudioStore,
    project: () => ({ id: "p1", kind: "local", path: dir }) as unknown as Project,
    complete: async (_job: string, _system: string, prompt: string) => answer(prompt, ++calls),
    enabled: () => true,
  } as never);
  return { service, calls: () => calls };
}

const allPolicy = (prompt: string) =>
  JSON.stringify({
    items: [...prompt.matchAll(/^(\d+)\. /gm)].map((m) => ({ n: Number(m[1]), kind: "policy" })),
  });

describe("sorting the old rules by kind", () => {
  it("saves each batch as it answers, keeps concurrent batches, and asks only what is left", async () => {
    const seen: { done: number; total: number }[] = [];
    let onDisk = -1;
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    // The first answer lands while the second is held; the third gives no kinds.
    const a = studio(async (prompt, n) => {
      if (n === 2) {
        await held;
        // The first batch is on disk before the second answers.
        onDisk = kinds().filter((k) => k === "policy").length;
      }
      if (n === 3) return JSON.stringify({ items: [] });
      if (n === 1) setTimeout(() => release(), 0);
      return allPolicy(prompt);
    });
    await tagRuleKinds(a.service, "p1", dir, undefined, (p) => seen.push(p));
    expect(onDisk).toBe(60);
    expect(seen[0]).toEqual({ done: 0, total: 3 });
    expect(seen.at(-1)).toEqual({ done: 3, total: 3 });
    // Both answered batches are on disk: neither write lost the other's kinds.
    expect(kinds().filter((k) => k === "policy")).toHaveLength(120);
    // A second run asks only the rules still without a kind: one batch, ten rules.
    const b = studio(async (prompt) => {
      expect([...prompt.matchAll(/^\d+\. /gm)]).toHaveLength(10);
      return allPolicy(prompt);
    });
    const again: { done: number; total: number }[] = [];
    await tagRuleKinds(b.service, "p1", dir, undefined, (p) => again.push(p));
    expect(b.calls()).toBe(1);
    expect(again).toEqual([
      { done: 0, total: 1 },
      { done: 1, total: 1 },
    ]);
    expect(kinds().every((k) => k === "policy")).toBe(true);
    // Nothing left: no call, and progress says so.
    const none: { done: number; total: number }[] = [];
    await tagRuleKinds(b.service, "p1", dir, undefined, (p) => none.push(p));
    expect(none).toEqual([{ done: 0, total: 0 }]);
  });
});
