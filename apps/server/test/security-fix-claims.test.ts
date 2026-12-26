import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AutomationRun, AutomationRunStatus } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { RunStore } from "../src/services/automations/runs";
import { removeTree } from "./support/remove-tree";

/**
 * Security fix automations take a batch at a time: a run records the findings it handed to its
 * session, and later runs leave them out while that fix may still be on its way to a merge.
 */
describe("findings claimed by security fix runs", () => {
  let dir: string;
  let db: Database;
  let runs: RunStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "codefactory-security-claims-"));
    db = openDatabase(join(dir, "codefactory.db"));
    runs = new RunStore(db.db, new EventStore(db.db));
  });
  afterEach(async () => {
    db.close();
    await removeTree(dir);
  });

  const save = (
    id: string,
    startedAt: string,
    status: AutomationRunStatus,
    findings: AutomationRun["findings"],
    projectId = "p1",
  ) =>
    runs.save({
      id,
      automationId: "a1",
      projectId,
      status,
      triggeredBy: "cron",
      startedBy: { kind: "automation", id: "a1" },
      purpose: "Fix Snyk issues",
      workKey: "automation:fix-snyk-issues",
      scope: { projectId },
      progress: null,
      skipReason: null,
      sessionId: "s1",
      issueNumber: null,
      findings,
      startedAt,
      finishedAt: status === "running" ? null : startedAt,
      error: status === "failed" ? { message: "boom" } : null,
    });

  it("keeps a run's findings, and lists the recent runs that didn't fail", () => {
    save("r1", "2026-12-01T06:00:00.000Z", "completed", [{ source: "snyk", id: "i1" }]);
    save("r2", "2026-12-02T06:00:00.000Z", "running", [{ source: "wiz", id: "w1" }]);
    save("r3", "2026-12-03T06:00:00.000Z", "failed", [{ source: "snyk", id: "i2" }]);
    save("r4", "2026-11-01T06:00:00.000Z", "completed", [{ source: "snyk", id: "old" }]);
    save("r5", "2026-12-03T06:00:00.000Z", "completed", [{ source: "snyk", id: "x" }], "p2");
    save("r6", "2026-12-04T06:00:00.000Z", "completed", null);
    expect(runs.get("r1").findings).toEqual([{ source: "snyk", id: "i1" }]);
    expect(runs.get("r6").findings).toBeNull();
    const held = runs
      .findingRuns("p1", "2026-11-22T00:00:00.000Z")
      .flatMap((r) => (r.findings ?? []).map((f) => `${f.source}:${f.id}`));
    expect(held.sort()).toEqual(["snyk:i1", "wiz:w1"]);
  });
});
