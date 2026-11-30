import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FactoryItemResponse, type MergeCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { allTools } from "../src/mcp/tools";
import { projectFactoryRoutes } from "../src/routes/factory";
import type { AppServices } from "../src/services/container";
import { ServiceError } from "../src/services/errors";
import { allowancesInUse } from "../src/services/factory/allowances";
import { diffFindingKey } from "../src/services/factory/diff-rules";
import { spotCheckReason } from "../src/services/factory/spot-checks";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * A person's allowance of a diff-rule finding (§10.1, Gates on the pull request): only a person
 * records one, it covers that exact finding, and work that then merges automatically is always
 * set aside for a spot-check.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const s = factorySteps(() => env);

const IGNORE = "// @ts-ignore";
const patch = (...added: string[]) =>
  ["@@ -10,2 +10,3 @@", " const a = 1;", ...added.map((l) => `+${l}`)].join("\n");
const keyOf = (text: string) => diffFindingKey("suppression", "src/counter.ts", text);
const checksOf = (id: string) =>
  Object.fromEntries(s.item(id).checks.map((c) => [c.name, c])) as Record<string, MergeCheck>;
const allow = (id: string, key: string, reason = "The upstream types are wrong") =>
  env.factory.allowFinding(env.project.id, id, { key, reason });
const codeOf = (error: unknown) => (error instanceof ServiceError ? error.code : String(error));

/** A feature in verification whose pull request adds `lines` to `src/counter.ts`. */
async function withFinding(...lines: string[]) {
  const created = s.backlogItem();
  await s.tick();
  const { pr, builder } = await s.openPr(created.id);
  env.gh.patches.set(pr.ref.number, [
    { path: "src/counter.ts", status: "modified", patch: patch(...lines) },
    { path: "test/counter.test.ts", status: "modified", patch: "" },
  ]);
  await s.tick();
  return { id: created.id, pr, builder };
}

describe("allowing a diff-rule finding", () => {
  it("sends a finding back to the builder, and lets it through once a person allows it", async () => {
    env = createFactoryEnv();
    // No revise rounds: the finding stops the item with its pull request open.
    s.enable("software_factory", { tuning: { maxFixAttempts: 0 } });
    const { id } = await withFinding(IGNORE);
    expect(s.item(id)).toMatchObject({ stage: "failed", failureKind: "checks" });
    expect(s.item(id).reason).toContain("diff_rules: 1 finding: src/counter.ts:11 new suppression");
    expect(s.item(id).diffRules?.findings.map((f) => f.key)).toEqual([keyOf(IGNORE)]);

    const allowed = await allow(id, keyOf(IGNORE));
    expect(allowed).toMatchObject({ stage: "verifying", reason: null, failureKind: null });
    expect(allowed.allowances).toEqual([
      expect.objectContaining({
        key: keyOf(IGNORE),
        rule: "suppression",
        path: "src/counter.ts",
        text: IGNORE,
        by: "user",
        reason: "The upstream types are wrong",
      }),
    ]);
    await s.tick();
    expect(checksOf(id).diff_rules).toMatchObject({
      state: "pass",
      detail: "1 finding allowed by a person",
    });
  });

  it("starts a revise round for a finding while rounds are left", async () => {
    env = createFactoryEnv();
    s.enable();
    const { id, builder } = await withFinding(IGNORE);
    expect(s.item(id)).toMatchObject({ stage: "building", attempts: 1 });
    expect(s.lastMessageTo(builder)).toContain("only a person can allow one");
  });

  it("covers that exact finding only: a changed or new one needs its own", async () => {
    env = createFactoryEnv();
    s.enable("software_factory", { tuning: { maxFixAttempts: 0 } });
    const { id, pr } = await withFinding(IGNORE);
    await allow(id, keyOf(IGNORE));
    await s.tick();
    expect(checksOf(id).diff_rules?.state).toBe("pass");
    // A later head keeps the allowed line and adds another suppression.
    const more = "// eslint-disable-next-line no-console";
    env.gh.patches.set(pr.ref.number, [
      { path: "src/counter.ts", status: "modified", patch: patch(IGNORE, more) },
    ]);
    env.gh.push(pr, "head-2");
    await s.tick();
    expect(checksOf(id).diff_rules?.state).toBe("fail");
    expect(checksOf(id).diff_rules?.detail).toMatch(/^1 finding: src\/counter\.ts:12/);
    // The allowed line edited: the old allowance no longer covers anything on the head.
    const edited = `${IGNORE} for now`;
    env.gh.patches.set(pr.ref.number, [
      { path: "src/counter.ts", status: "modified", patch: patch(edited) },
    ]);
    s.failed(id);
    env.factory.data.updateItem(id, (i) => ({ ...i, stage: "verifying", finishedAt: null }));
    env.gh.push(pr, "head-3");
    await s.tick();
    expect(s.item(id).diffRules?.findings.map((f) => f.key)).toEqual([keyOf(edited)]);
    expect(allowancesInUse(s.item(id))).toEqual([]);
    expect(checksOf(id).diff_rules?.state).toBe("fail");
  });

  it("refuses a finding that isn't on the head, one allowed already, and a missing reason", async () => {
    env = createFactoryEnv();
    s.enable("software_factory", { tuning: { maxFixAttempts: 0 } });
    const { id } = await withFinding(IGNORE);
    await expect(allow(id, keyOf("// @ts-nocheck"))).rejects.toSatisfy(
      (e) => codeOf(e) === "finding_not_found",
    );
    await expect(allow("no-such-item", keyOf(IGNORE))).rejects.toSatisfy(
      (e) => codeOf(e) === "item_not_found",
    );
    await allow(id, keyOf(IGNORE));
    await expect(allow(id, keyOf(IGNORE))).rejects.toSatisfy(
      (e) => codeOf(e) === "finding_allowed",
    );
    expect(s.item(id).allowances).toHaveLength(1);
  });
});

describe("an automatic merge with an allowance", () => {
  const item = {
    id: "0b7c-item",
    source: "issue" as const,
    trust: "trusted" as const,
    largeChange: null,
  };
  const finding = {
    key: keyOf(IGNORE),
    rule: "suppression" as const,
    path: "src/counter.ts",
    line: 11,
    text: IGNORE,
  };
  const allowance = {
    key: finding.key,
    rule: finding.rule,
    path: finding.path,
    text: finding.text,
    by: "user" as const,
    reason: "Known",
    at: "2026-11-30T10:00:00.000Z",
  };
  const rules = (findings: (typeof finding)[]) => ({
    head: "h1",
    findings,
    unchecked: [],
    partial: false,
    at: allowance.at,
  });
  const allowed = { ...item, allowances: [allowance], diffRules: rules([finding]) };

  it("is always set aside, also with spot-checks off, and a revert too", () => {
    expect(spotCheckReason(allowed, 0, true)).toBe("allowance");
    expect(spotCheckReason(allowed, 100, true)).toBe("allowance");
    expect(spotCheckReason({ ...allowed, source: "revert" }, 0, true)).toBe("allowance");
    // A person merged it on GitHub: they looked at it themselves.
    expect(spotCheckReason(allowed, 0, false)).toBeNull();
  });

  it("isn't set aside for an allowance that covers nothing on the head any more", () => {
    // The builder removed the line after it was allowed.
    const removed = { ...allowed, diffRules: rules([]) };
    expect(allowancesInUse(removed)).toEqual([]);
    expect(spotCheckReason(removed, 0, true)).toBeNull();
    expect(spotCheckReason({ ...item, allowances: [], diffRules: rules([finding]) }, 0, true)).toBe(
      null,
    );
  });

  it("leaves the other reasons as they were: off with a share of 0", () => {
    expect(spotCheckReason({ ...item, trust: "admitted" }, 0, true)).toBeNull();
    expect(spotCheckReason({ ...item, largeChange: "Migration" }, 0, true)).toBeNull();
    expect(spotCheckReason(item, 0, true)).toBeNull();
  });

  it("goes on the spot-check list when the factory merges it, with spot-checks off", async () => {
    env = createFactoryEnv();
    s.enable("software_factory", { tuning: { maxFixAttempts: 0 } });
    const { id, builder } = await withFinding(IGNORE);
    await allow(id, keyOf(IGNORE));
    await s.tick();
    // The item had stopped, so cleanup removed its worktree: the builder brings it back before
    // a reviewer starts there.
    await env.setStatus(builder, "idle");
    await s.tick();
    s.review(id);
    await s.tick();
    expect(s.item(id)).toMatchObject({
      stage: "watching",
      spotCheck: { reason: "allowance", state: "pending" },
    });
    const status = await env.factory.status(env.project.id);
    expect(status.spotChecks.percent).toBe(0);
    expect(status.spotChecks.pending.map((p) => p.itemId)).toEqual([id]);
  });
});

describe("who can allow a finding", () => {
  it("is the route a person's UI calls, with a reason", async () => {
    const calls: unknown[] = [];
    const app = projectFactoryRoutes({
      factory: {
        allowFinding: async (projectId: string, itemId: string, req: unknown) => {
          calls.push({ projectId, itemId, req });
          return { id: itemId };
        },
        itemResponse: async (_projectId: string, found: unknown) => ({
          item: found,
          cost: null,
          rail: null,
        }),
      },
    } as unknown as AppServices);
    const post = (body: unknown) =>
      app.request("/p1/factory/items/i1/allowances", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const ok = await post({ key: "suppression:abc", reason: "Upstream types" });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { rail?: unknown };
    expect(FactoryItemResponse.shape.rail.parse(body.rail)).toBeNull();
    expect(calls).toEqual([
      { projectId: "p1", itemId: "i1", req: { key: "suppression:abc", reason: "Upstream types" } },
    ]);
    for (const bad of [{ key: "suppression:abc" }, { key: "suppression:abc", reason: " " }, {}]) {
      expect((await post(bad)).status).toBe(400);
    }
    expect(calls).toHaveLength(1);
  });

  it("is no agent: no tool an agent can call allows a finding", () => {
    // By name and description: nothing offered to an agent speaks of allowing a finding.
    for (const tool of allTools) {
      const text = `${tool.name} ${tool.description ?? ""}`.toLowerCase();
      expect(text, tool.name).not.toMatch(/allowance|allow_finding|allow a finding|diff.rule/);
    }
    // By code: only the factory service and the HTTP route reach `allowFinding`.
    const root = join(__dirname, "..", "src");
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? files(join(dir, e.name))
          : e.name.endsWith(".ts")
            ? [join(dir, e.name)]
            : [],
      );
    const callers = files(root)
      .filter((file) => /\ballowFinding\b/.test(readFileSync(file, "utf8")))
      .map((file) => file.slice(root.length + 1).replace(/\\/g, "/"))
      .sort();
    expect(callers).toEqual([
      "routes/factory.ts",
      "services/factory/allowances.ts",
      "services/factory/factory-service.ts",
    ]);
  });
});
