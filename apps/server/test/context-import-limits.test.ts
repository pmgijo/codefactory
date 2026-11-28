import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RUN_MAX_MS } from "../src/services/context/import/loop";
import { createImportEnv, type ImportEnv, importProvider } from "./support/import-env";
import { collect, writing } from "./support/import-steps";

/**
 * What bounds a site import (§12.7): its budget from the usage ledger, a person's stop, the
 * time one agent may take, and a provider that can't run it. Each stops the import where it is,
 * and it carries on from the same stage when it is resumed.
 */

let env: ImportEnv;
beforeEach(() => {
  env = createImportEnv();
});
afterEach(() => env.close());

const inboxOf = (id: string) => env.inbox.find(`inbox:context-import:${id}`);

describe("site import limits", () => {
  it("stops at its budget, tells the person, and carries on once the budget is raised", async () => {
    const imp = await writing(env);
    const writer = env.sessionOf(imp.id, { stage: "write", topicId: "t1" });
    env.spendOn(env.sessionOf(imp.id, { stage: "collect" }).id, 1.25);
    env.spendOn(writer.id, 1.8);
    await env.imports.tick(imp.id);

    expect(env.get(imp.id)).toMatchObject({
      state: "stopped",
      reason: "Budget reached: $3.05 of $3.00",
      resumeTo: "working",
      topics: [{ stage: "write", run: null }],
    });
    expect(env.stopped).toContain(writer.id);
    expect(inboxOf(imp.id)).toMatchObject({
      status: "open",
      notify: "needs_you",
      priority: "high",
    });
    expect(env.imports.list("p1").imports[0]).toMatchObject({ state: "stopped", needsYou: 1 });
    // What it cost, by stage and by topic, from the ledger.
    expect(env.imports.view("p1", imp.id).spend).toMatchObject({
      total: { usd: 3.05, turns: 2 },
      collect: { usd: 1.25 },
      plan: { usd: 0 },
      topics: { t1: { usd: 1.8 } },
    });

    // Resumed with the same budget, it stops again at once, without starting anything.
    const starts = env.starts.length;
    await env.imports.resumeImport("p1", imp.id, {});
    expect(env.get(imp.id).state).toBe("stopped");
    expect(env.starts).toHaveLength(starts);

    await env.imports.resumeImport("p1", imp.id, { budget: { usd: 10 } });
    const resumed = env.get(imp.id);
    expect(resumed).toMatchObject({ state: "working", reason: null, resumeTo: null });
    expect(resumed.request.budget).toEqual({ usd: 10 });
    // The stopped writer can't take another message: a new one has the topic.
    expect(resumed.topics[0]?.run?.sessionId).not.toBe(writer.id);
    expect(inboxOf(imp.id)?.status).toBe("resolved");
  });

  it("counts tokens where no price is known", async () => {
    const imp = await env.begin({ budget: { tokens: 50_000 } });
    const collector = env.sessionOf(imp.id, { stage: "collect" });
    env.spendOn(collector.id, 0, 60_000);
    await env.imports.tick(imp.id);
    expect(env.get(imp.id)).toMatchObject({
      state: "stopped",
      reason: "Budget reached: 60,000 of 50,000 tokens",
      resumeTo: "collecting",
    });
  });

  it("stops when a person says so, without an inbox item, and resumes where it was", async () => {
    const imp = await env.begin();
    const collector = await collect(env, imp, 2);
    const planner = env.sessionOf(imp.id, { stage: "plan" });
    const view = await env.imports.stopImport("p1", imp.id);
    expect(view.import).toMatchObject({ state: "stopped", reason: "Stopped by you", run: null });
    expect(env.stopped).toEqual(expect.arrayContaining([collector.id, planner.id]));
    expect(inboxOf(imp.id)).toBeUndefined();
    // A stopped import starts nothing, and its sessions can hand nothing in.
    await env.imports.tick(imp.id);
    expect(env.get(imp.id).state).toBe("stopped");
    await expect(
      env.imports.submitPlan(planner.id, { topics: [], skipped: [] }),
    ).rejects.toMatchObject({ code: "context_import_not_yours" });

    await env.imports.resumeImport("p1", imp.id, {});
    expect(env.get(imp.id)).toMatchObject({
      state: "planning",
      pages: [{ id: "p1" }, { id: "p2" }],
    });
    expect(env.get(imp.id).run?.sessionId).not.toBe(planner.id);
    await expect(env.imports.resumeImport("p1", imp.id, {})).rejects.toMatchObject({
      code: "context_import_not_stopped",
    });
  });

  it("fails the whole import when its provider can't run, instead of trying every topic", async () => {
    const imp = await env.begin();
    const collector = env.sessionOf(imp.id, { stage: "collect" });
    env.endTurn(collector.id, { message: "OAuth access token has been revoked.", kind: "auth" });
    await env.imports.tick(imp.id);

    expect(env.get(imp.id)).toMatchObject({
      state: "failed",
      reason: "alpha can't run the import: OAuth access token has been revoked.",
      resumeTo: "collecting",
    });
    // One session was tried, not three.
    expect(env.starts).toHaveLength(1);
    expect(inboxOf(imp.id)).toMatchObject({ kind: "run_failed", notify: "failure" });

    // Once the person has signed in again, resuming starts a fresh collector.
    await env.imports.resumeImport("p1", imp.id, {});
    expect(env.get(imp.id).state).toBe("collecting");
    expect(env.sessionOf(imp.id, { stage: "collect" }).id).not.toBe(collector.id);
    expect(inboxOf(imp.id)?.status).toBe("resolved");
  });

  it("chooses the provider again when it is resumed, from the settings as they are then", async () => {
    env.providers = [
      importProvider("alpha"),
      importProvider("beta"),
      importProvider("bare", false),
    ];
    const imp = await env.begin();
    expect(imp.provider).toBe("alpha");
    const collector = env.sessionOf(imp.id, { stage: "collect" });
    env.endTurn(collector.id, { message: "Token revoked.", kind: "auth" });
    await env.imports.tick(imp.id);
    expect(env.get(imp.id).state).toBe("failed");

    // The person names a provider that can't run an import: refused, and nothing starts.
    env.configured = "bare";
    const starts = env.starts.length;
    await expect(env.imports.resumeImport("p1", imp.id, {})).rejects.toMatchObject({
      code: "context_import_provider_unsupported",
    });
    expect(env.get(imp.id)).toMatchObject({ state: "failed", provider: "alpha" });
    expect(env.starts).toHaveLength(starts);

    // They name one that can: the import moves to it, with a new collector there.
    env.configured = "beta";
    await env.imports.resumeImport("p1", imp.id, {});
    expect(env.get(imp.id)).toMatchObject({ state: "collecting", provider: "beta" });
    expect(env.sessionOf(imp.id, { stage: "collect" })).toMatchObject({ provider: "beta" });
    expect(env.starts.at(-1)?.provider).toBe("beta");
  });

  it("fails an import whose collector saved nothing, and moves on once it saved a page", async () => {
    const empty = await env.begin();
    const first = env.sessionOf(empty.id, { stage: "collect" });
    for (let i = 0; i < 3; i++) {
      env.endTurn(env.sessionOf(empty.id, { stage: "collect" }).id);
      await env.imports.tick(empty.id);
    }
    expect(env.get(empty.id)).toMatchObject({
      state: "failed",
      reason: "The collector stopped 3 times without saving a page",
    });
    // The same collector was asked again twice before the import gave up.
    expect(env.messages.filter((m) => m.sessionId === first.id)).toHaveLength(2);

    // A collector that saved pages and then stopped, however it stopped, has done its job.
    const other = await env.begin({ url: "https://other.example/docs/" });
    const collector = env.sessionOf(other.id, { stage: "collect" });
    await env.save(collector.id, "https://other.example/docs/a", "Rule. ".repeat(60));
    env.endTurn(collector.id, { message: "The model returned an error", kind: "fatal" });
    await env.imports.tick(other.id);
    expect(env.get(other.id)).toMatchObject({ state: "planning", pages: [{ id: "p1" }] });
  });

  it("stops an agent that runs over its time, but not one waiting on a person", async () => {
    const imp = await writing(env);
    const writer = env.sessionOf(imp.id, { stage: "write", topicId: "t1" });

    // Waiting on the person (an approval, a sign-in) is not running late.
    env.sessions.update(writer.id, (s) => ({ ...s, status: "waiting" }));
    env.clock.offsetMs = RUN_MAX_MS + 60_000;
    await env.imports.tick(imp.id);
    expect(env.stopped).not.toContain(writer.id);
    expect(env.get(imp.id).topics[0]).toMatchObject({ attempts: 0, run: { sessionId: writer.id } });

    env.sessions.update(writer.id, (s) => ({ ...s, status: "running" }));
    await env.imports.tick(imp.id);
    expect(env.stopped).toContain(writer.id);
    const topic = env.get(imp.id).topics[0];
    expect(topic).toMatchObject({ stage: "write", attempts: 1 });
    // Its session is stopped, so a new writer has the topic.
    expect(topic?.run?.sessionId).not.toBe(writer.id);
  });
});
