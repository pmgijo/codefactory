import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Project,
  type StudioDoc,
  StudioDoc as StudioDocSchema,
  StudioLegacyModule,
} from "@codefactory/contracts";
import { afterAll, describe, expect, it, vi } from "vitest";
import { writeModule } from "../src/services/studio/legacy-files";
import type { StudioStore } from "../src/services/studio/store";
import { StudioService } from "../src/services/studio/studio-service";
import { removeTree } from "./support/remove-tree";

/** Retry asks only the capabilities that failed; a failure with nothing left to compare goes. */

const at = "2027-01-02T06:51:00.000Z";
const dir = mkdtempSync(join(tmpdir(), "cf-parity-retry-"));
afterAll(() => removeTree(dir));
mkdirSync(join(dir, "old"), { recursive: true });
const feature = (id: string, cap: string) => ({
  id,
  name: `Feature ${id}`,
  capabilityId: cap,
  code: [{ path: "src/Loans.java", line: 1 }],
  rules: [{ id: `BR-${id}`, statement: "A loan above 500000 is referred", kind: "policy" }],
});
writeModule(
  dir,
  StudioLegacyModule.parse({
    module: "loans",
    code: "LOANS",
    scannedAt: at,
    features: [feature("1", "cap.failed"), feature("2", "cap.done"), feature("3", "cap.new")],
  }),
);
const failed = (capabilityId: string) => ({
  capabilityId,
  status: "failed",
  startedAt: at,
  finishedAt: at,
  failed: [{ check: "main", name: "The business rules", error: "Timed out" }],
  error: "Timed out",
});

function setup() {
  let saved: StudioDoc = StudioDocSchema.parse({
    projectId: "p1",
    createdAt: at,
    updatedAt: at,
    sources: [{ id: "s1", kind: "legacy", title: "Old app", path: "old", addedAt: at }],
    domains: [
      {
        id: "d",
        name: "Lending",
        capabilities: ["cap.failed", "cap.done", "cap.new", "cap.gone"].map((id) => ({
          id,
          name: id,
        })),
      },
    ],
    parity: [
      failed("cap.failed"),
      { capabilityId: "cap.done", status: "done", startedAt: at, finishedAt: at },
      // Its old features were set aside since: nothing is left to retry.
      failed("cap.gone"),
    ],
  });
  const studio = new StudioService({
    // What the view reads besides the record answers nothing here.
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
    project: () =>
      ({ id: "p1", kind: "local", path: dir, visionPath: "VISION.md" }) as unknown as Project,
    // The checks themselves never answer: only what the run takes on is looked at.
    complete: () => new Promise<string>(() => {}),
    enabled: () => true,
  } as never);
  return { studio, doc: () => saved };
}

const status = (d: StudioDoc) =>
  Object.fromEntries(d.parity.map((p) => [p.capabilityId, p.status]));

describe("retrying a compare", () => {
  it("asks only the failed capability, and drops a failure with nothing left to compare", () => {
    const { studio, doc } = setup();
    studio.parity.run("p1", null, true);
    expect(status(doc())).toEqual({ "cap.failed": "checking", "cap.done": "done" });
  });

  it("includes the failed capability in a compare of what is left", () => {
    const { studio, doc } = setup();
    studio.parity.run("p1");
    expect(status(doc())).toEqual({
      "cap.failed": "checking",
      "cap.new": "checking",
      "cap.done": "done",
    });
  });

  it("carries on by itself after a restart left a compare of what was left", async () => {
    const { studio, doc } = setup();
    const left = {
      ...doc(),
      parity: doc().parity.map((p) =>
        p.capabilityId === "cap.failed" ? { ...p, status: "checking" as const, before: null } : p,
      ),
    };
    const run = vi.spyOn(studio.parity, "run").mockImplementation(() => studio.view("p1"));
    studio.parity.settleStopped("p1", left);
    await new Promise((r) => setImmediate(r));
    expect(run).toHaveBeenCalledWith("p1");
  });

  it("doesn't start again a recompare of what was already compared", async () => {
    const { studio, doc } = setup();
    const left = {
      ...doc(),
      parity: doc().parity.map((p) =>
        p.capabilityId === "cap.done"
          ? { ...p, status: "checking" as const, before: "done" as const }
          : p,
      ),
    };
    const run = vi.spyOn(studio.parity, "run").mockImplementation(() => studio.view("p1"));
    studio.parity.settleStopped("p1", left);
    await new Promise((r) => setImmediate(r));
    expect(run).not.toHaveBeenCalled();
  });
});
