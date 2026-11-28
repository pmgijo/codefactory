import { existsSync } from "node:fs";
import { join } from "node:path";
import { ContextImportRequest } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImportEnv, IMPORT_URL, type ImportEnv, importProvider } from "./support/import-env";
import { check, collect, pageText, plan, planOf, write, writing } from "./support/import-steps";

/**
 * The site import (§12.7): collect, plan, write, check and review as distinct stages, each done
 * by its own agent session and moved on by server code. The failed-check path is in
 * `context-import-check.test.ts`, limits and safety in `context-import-safety.test.ts`, and
 * restarts in `context-import-recovery.test.ts`.
 */

let env: ImportEnv;
beforeEach(() => {
  env = createImportEnv();
});
afterEach(() => env.close());

const SLUG = "policies/topic-1";

describe("site import stages", () => {
  it("runs each stage in its own session and hands the checked draft to a person", async () => {
    const imp = await env.begin();
    expect(imp).toMatchObject({ state: "collecting", provider: "alpha", host: "policies.example" });
    expect(env.starts).toHaveLength(1);
    expect(env.starts[0]).toMatchObject({
      autonomy: "read_only",
      provider: "alpha",
      workKey: `context-import:${imp.id}:collect`,
      workspace: { mode: "repo_root" },
      input: { from: "codefactory" },
    });

    await collect(env, imp, 2);
    expect(env.get(imp.id)).toMatchObject({
      state: "planning",
      pages: [{ id: "p1" }, { id: "p2" }],
    });
    // Page text is in CodeFactory's data folder: not in the project, and not in the record.
    expect(env.files.readPage(imp.id, "p1")).toContain("Rule 1");
    expect(existsSync(join(env.repo, ".codefactory"))).toBe(false);
    expect(JSON.stringify(env.get(imp.id))).not.toContain("second approval");

    expect(await plan(env, imp, planOf([["p1", "p2"]]))).toContain("1 document will be written");
    expect(env.get(imp.id)).toMatchObject({
      state: "working",
      topics: [{ id: "t1", slug: SLUG, stage: "write", pageIds: ["p1", "p2"] }],
    });

    await write(env, imp, "t1");
    // Written, but not checked yet: nothing waits under To review.
    expect(env.get(imp.id).topics[0]).toMatchObject({ stage: "check" });
    expect(env.drafts.list("p1").drafts).toEqual([]);

    await check(env, imp, "t1", "pass");
    const done = env.get(imp.id);
    expect(done).toMatchObject({
      state: "finished",
      topics: [{ stage: "review", round: 0, check: { verdict: "pass" }, decision: null }],
    });
    // Four pieces of work, four sessions.
    expect(new Set(done.sessionIds).size).toBe(4);
    expect(env.starts.map((s) => s.workKey?.split(":").slice(2).join(":"))).toEqual([
      "collect",
      "plan",
      "write:t1",
      "check:t1",
    ]);

    const [draft] = env.drafts.list("p1").drafts;
    expect(draft).toMatchObject({
      slug: SLUG,
      check: { verdict: "pass", importId: imp.id, topicId: "t1" },
      // The source link is the topic's first page, whatever the writer said.
      meta: { sourceUrl: `${IMPORT_URL}page-1` },
    });
    expect(env.imports.view("p1", imp.id).pendingDrafts).toEqual([SLUG]);
    expect(env.inbox.find(`inbox:context-import:${imp.id}`)).toMatchObject({
      status: "open",
      title: "Context import of policies.example: 1 draft to review",
    });

    // Nothing reaches the library, or any agent, before the person approves it.
    expect(env.context.library("p1").docs).toEqual([]);
    env.drafts.approve("p1", SLUG);
    expect(env.context.library("p1").docs.map((d) => d.slug)).toEqual([SLUG]);
    expect(env.get(imp.id).topics[0]?.decision).toBe("approved");
    expect(env.imports.list("p1").imports[0]).toMatchObject({ state: "finished", needsYou: 0 });
    expect(env.inbox.find(`inbox:context-import:${imp.id}`)?.status).toBe("resolved");
  });

  it("writes one draft per topic, a few agents at a time, and merges pages into a topic", async () => {
    const imp = await env.begin({ maxAgents: 2 });
    await collect(env, imp, 4);
    await plan(env, imp, planOf([["p1", "p2"], ["p3"], ["p4"]]));
    // Three topics wait, two agents may work.
    const running = () =>
      env
        .get(imp.id)
        .topics.filter((t) => t.run !== null)
        .map((t) => `${t.stage}:${t.id}`);
    expect(running()).toEqual(["write:t1", "write:t2"]);

    await write(env, imp, "t1");
    // A check goes before new writing: the freed agent checks t1, and t3 still waits.
    expect(running()).toEqual(["check:t1", "write:t2"]);
    await check(env, imp, "t1", "pass");
    expect(running()).toEqual(["write:t2", "write:t3"]);
    expect(env.get(imp.id).state).toBe("working");
  });

  it("refuses a plan that leaves a page out, reuses a slug or names pages that don't exist", async () => {
    const imp = await env.begin({ dir: "policies" });
    await collect(env, imp, 3);
    const planner = env.sessionOf(imp.id, { stage: "plan" });
    const bad = {
      topics: [
        { title: "A", slug: "policies/a", action: "new" as const, pageIds: ["p1", "p9"] },
        { title: "B", slug: "policies/a", action: "update" as const, pageIds: ["p2"] },
        { title: "C", slug: "other/c", action: "new" as const, pageIds: ["p2"] },
      ],
      skipped: [],
    };
    const refused = await env.imports.submitPlan(planner.id, bad).catch((e: Error) => e.message);
    expect(refused).toContain("no such page p9");
    expect(refused).toContain("used by two topics");
    expect(refused).toContain("the library has no such document");
    expect(refused).toContain("every document goes under policies/");
    expect(refused).toContain("In no topic and not skipped: p3");
    expect(env.get(imp.id)).toMatchObject({ state: "planning", topics: [] });

    // The planner fixes it in the same turn: every page is in a topic or skipped with a reason.
    await plan(env, imp, planOf([["p1", "p2"]], ["p3"]));
    expect(env.get(imp.id)).toMatchObject({
      state: "working",
      skipped: [{ pageId: "p3", reason: "Not about code" }],
    });
  });

  it("finishes with nothing to write when the plan finds no topic", async () => {
    const imp = await env.begin();
    await collect(env, imp, 1);
    await plan(env, imp, planOf([], ["p1"]));
    expect(env.get(imp.id)).toMatchObject({
      state: "finished",
      reason: "The plan found no topic worth a document",
    });
  });

  it("runs one import per site, and none on a provider that can't run it", async () => {
    const request = ContextImportRequest.parse({ url: IMPORT_URL });
    // Its sessions would get no CodeFactory tools: they could neither read the site nor submit.
    env.providers = [importProvider("notools", false)];
    await expect(env.imports.begin("p1", request)).rejects.toMatchObject({
      code: "context_import_no_provider",
    });
    env.configured = "notools";
    await expect(env.imports.begin("p1", request)).rejects.toMatchObject({
      code: "context_import_provider_unsupported",
    });
    // Not signed in: refused with what to do, instead of starting a session that fails.
    env.configured = null;
    env.providers = [importProvider("alpha")];
    env.notReady = { alpha: "alpha is not signed in: run `alpha login`" };
    await expect(env.imports.begin("p1", request)).rejects.toThrow(/alpha is not signed in/);
    expect(env.starts).toEqual([]);
    expect(env.imports.list("p1").imports).toEqual([]);

    // The next provider that can run it is used.
    env.providers = [importProvider("alpha"), importProvider("beta")];
    const imp = await env.begin();
    expect(imp.provider).toBe("beta");
    expect(env.starts[0]?.provider).toBe("beta");
    expect(await env.imports.begin("p1", request)).toEqual({
      status: "already_running",
      importId: imp.id,
    });
    expect(env.starts).toHaveLength(1);
  });

  it("keeps a submitted draft out of review until its check has run", async () => {
    const imp = await writing(env);
    const writer = env.sessionOf(imp.id, { stage: "write", topicId: "t1" });
    await env.imports.submitDraft(writer.id, {
      title: "Draft",
      summary: "A summary.",
      keywords: ["transfer"],
      body: pageText("Rule 1"),
    });
    // Its part is done: a second submission is refused, and still nothing is under review.
    await expect(
      env.imports.submitDraft(writer.id, { title: "x", summary: "y", keywords: ["z"], body: "b" }),
    ).rejects.toMatchObject({ code: "context_import_not_yours" });
    expect(env.drafts.list("p1").drafts).toEqual([]);
    expect(existsSync(join(env.repo, ".codefactory"))).toBe(false);
  });
});
