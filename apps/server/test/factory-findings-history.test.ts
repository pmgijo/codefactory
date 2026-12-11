import type {
  FactoryItem,
  FactoryItemStage,
  SecurityFinding,
  Session,
} from "@codefactory/contracts";
import { findingFingerprint } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reportScanFindings } from "../src/services/factory/findings-batch";
import { findingsLeftOut, newFindingResults } from "../src/services/factory/findings-history";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/**
 * What earlier batches of scan findings did with each finding (`findings-history.ts`), so the
 * Automated Workflow doesn't try the same fix again: the tool drops a fixed finding only after it
 * scans the merged default branch, and keeps reporting one a builder left on purpose.
 */

const finding = (id: string, over: Partial<SecurityFinding> = {}): SecurityFinding => ({
  source: "snyk",
  id,
  title: `Finding ${id}`,
  severity: "high",
  kind: "dependency",
  package: { name: `pkg-${id}`, version: "1.0.0" },
  fix: null,
  refs: [],
  file: null,
  line: null,
  url: null,
  where: null,
  introducedAt: null,
  ...over,
});

let env: FactoryEnv;
beforeEach(() => {
  env = createFactoryEnv();
});
afterEach(() => env.close());

const DAY = 86_400_000;
const now = () => env.factory.ctx.now();

/** A batch of `findings` at `stage`, finished `daysAgo` days ago. */
function batch(
  findings: SecurityFinding[],
  stage: FactoryItemStage,
  daysAgo = 0,
  over: Partial<FactoryItem> = {},
): FactoryItem {
  return env.factory.ctx.store.createItem({
    projectId: env.project.id,
    workKey: `snyk:${Math.random()}`,
    title: "batch",
    summary: "",
    source: "snyk",
    stage,
    type: "bug",
    findings: findings.map((f) => ({ source: f.source, id: f.id })),
    findingResults: newFindingResults(findings),
    finishedAt: new Date(now().getTime() - daysAgo * DAY).toISOString(),
    ...over,
  });
}

const leftOut = (open: SecurityFinding[]) =>
  Object.fromEntries(
    findingsLeftOut(env.factory.ctx.store.items(env.project.id), open, now()).keys,
  );

describe("which findings the next batch leaves out", () => {
  it("leaves a fixed finding for the tool's next scan, then tries once more, then leaves it to a person", () => {
    const fresh = finding("fresh");
    batch([fresh], "merged", 1);
    expect(leftOut([fresh])).toEqual({ "snyk:fresh": "settling" });
    // The scan should have dropped it by now: one more try.
    const old = finding("old");
    batch([old], "merged", 20);
    expect(leftOut([old])).toEqual({});
    // That try didn't take either: no third.
    batch([old], "merged", 20);
    expect(leftOut([old])).toEqual({ "snyk:old": "tried" });
  });

  it("counts failed and reverted batches as tries, and waits after a failure", () => {
    const a = finding("a");
    batch([a], "failed", 1);
    expect(leftOut([a])).toEqual({ "snyk:a": "settling" });
    batch([a], "reverted", 0);
    expect(leftOut([a])).toEqual({ "snyk:a": "tried" });
  });

  it("leaves a finding left on purpose until the tool reports it differently", () => {
    const a = finding("a");
    const item = batch([a], "merged", 30);
    env.factory.ctx.store.updateItem(item.id, (i) => ({
      ...i,
      findingResults: i.findingResults.map((r) => ({
        ...r,
        outcome: "left",
        reason: "No fixed version yet",
      })),
    }));
    expect(leftOut([a])).toEqual({ "snyk:a": "left" });
    expect(leftOut([finding("a", { fix: "Upgrade to 1.0.1" })])).toEqual({});
  });

  it("holds a finding in flight, and keeps a rejected batch's until it changes", () => {
    const a = finding("a");
    const b = finding("b");
    batch([a], "verifying");
    batch([b], "rejected", 40);
    expect(leftOut([a, b])).toEqual({ "snyk:a": "in_flight", "snyk:b": "rejected" });
    expect(leftOut([a, finding("b", { severity: "critical" })])).toEqual({
      "snyk:a": "in_flight",
    });
  });

  it("treats batches from before the history as before: held while in flight or recent", () => {
    const a = finding("a");
    batch([a], "rejected", 0, { findingResults: [] });
    batch([finding("b")], "merged", 1, { findingResults: [] });
    expect(leftOut([a, finding("b")])).toEqual({ "snyk:b": "settling" });
  });

  it("fingerprints a finding by severity, package and suggested fix", () => {
    const a = finding("a");
    expect(findingFingerprint(a)).toBe(findingFingerprint(finding("a", { title: "renamed" })));
    expect(findingFingerprint(a)).not.toBe(
      findingFingerprint({ ...a, package: { name: "pkg-a", version: "1.0.1" } }),
    );
  });
});

describe("the builder's report of what it did with each finding", () => {
  it("records fixed and left findings, ignores unknown ids and names the ones still missing", () => {
    const item = batch([finding("a"), finding("b"), finding("c")], "building", 0, {
      builderSessionId: "builder-1",
    });
    const session = { id: "builder-1", projectId: env.project.id } as Session;
    const res = reportScanFindings(env.factory.ctx, session, {
      findings: [
        { id: "a", outcome: "fixed" },
        { id: "b", outcome: "left", reason: "False positive: test fixture" },
        { id: "zzz", outcome: "fixed" },
      ],
    });
    expect(res.recorded).toBe(2);
    expect(res.unknown).toEqual(["zzz"]);
    expect(res.next).toContain("Still not reported: c");
    const saved = env.factory.ctx.store.item(item.id);
    expect(saved?.findingResults.map((r) => [r.id, r.outcome, r.reason])).toEqual([
      ["a", "fixed", null],
      ["b", "left", "False positive: test fixture"],
      ["c", "pending", null],
    ]);
  });

  it("refuses a session that isn't building a findings batch", () => {
    batch([finding("a")], "building", 0, { builderSessionId: "builder-1" });
    const other = { id: "someone-else", projectId: env.project.id } as Session;
    expect(() =>
      reportScanFindings(env.factory.ctx, other, { findings: [{ id: "a", outcome: "fixed" }] }),
    ).toThrow(/not building/);
  });
});
