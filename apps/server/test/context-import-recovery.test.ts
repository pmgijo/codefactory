import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { halt } from "../src/services/context/import/steps";
import { createImportEnv, type ImportEnv } from "./support/import-env";
import { check, collect, plan, planOf, write, writing } from "./support/import-steps";

/**
 * A site import across a server restart (§12.7): its state is the stored import and its
 * sessions' rows, so a new service over the same database carries on where the old one was. It
 * neither loses work nor starts a second session for work that already has one.
 */

let env: ImportEnv;
beforeEach(() => {
  env = createImportEnv();
});
afterEach(() => env.close());

const SLUG = "policies/topic-1";

describe("site import restart recovery", () => {
  it("carries on from every stage without starting anything twice", async () => {
    const imp = await env.begin();
    env.restart();
    await env.imports.tickAll();
    // The collector is still at work: it is left alone.
    expect(env.starts).toHaveLength(1);

    await collect(env, imp, 2);
    env.restart();
    await env.imports.tickAll();
    expect(env.get(imp.id)).toMatchObject({
      state: "planning",
      pages: [{ id: "p1" }, { id: "p2" }],
    });
    expect(env.starts).toHaveLength(2);

    await plan(env, imp, planOf([["p1", "p2"]]));
    env.restart();
    await env.imports.tickAll();
    expect(env.starts).toHaveLength(3);

    // The writer's submission is accepted by the new service, as it held the work before.
    await write(env, imp, "t1");
    env.restart();
    await env.imports.tickAll();
    expect(env.starts).toHaveLength(4);
    // The unchecked draft survived in the data folder, and still nothing is under review.
    expect(env.files.readDraft(imp.id, "t1")).toMatchObject({ slug: SLUG });
    expect(env.drafts.list("p1").drafts).toEqual([]);

    await check(env, imp, "t1", "pass");
    env.restart();
    await env.imports.tickAll();
    expect(env.get(imp.id).state).toBe("finished");
    expect(env.starts).toHaveLength(4);
    // The check of the waiting draft is read from the stored import, not from memory.
    expect(env.drafts.list("p1").drafts[0]).toMatchObject({
      slug: SLUG,
      check: { verdict: "pass" },
    });
    env.drafts.approve("p1", SLUG);
    expect(env.get(imp.id).topics[0]?.decision).toBe("approved");
  });

  it("gives work whose session died while the server was down to a new session", async () => {
    const imp = await writing(env);
    const writer = env.sessionOf(imp.id, { stage: "write", topicId: "t1" });
    // The runner went down with the server: the session can't take another message.
    env.sessions.update(writer.id, (s) => ({ ...s, status: "stopped" }));
    env.restart();
    await env.imports.tickAll();

    const topic = env.get(imp.id).topics[0];
    expect(topic).toMatchObject({ stage: "write", attempts: 1 });
    expect(topic?.run?.sessionId).not.toBe(writer.id);
    expect(env.starts).toHaveLength(4);
    await write(env, imp, "t1");
    await check(env, imp, "t1", "pass");
    expect(env.get(imp.id).state).toBe("finished");
  });

  it("adopts a session it started just before the restart instead of starting a second", async () => {
    const imp = await writing(env);
    const writer = env.sessionOf(imp.id, { stage: "write", topicId: "t1" });
    // The server stopped between starting the writer and recording it: the stored import still
    // shows the topic waiting for an agent.
    const stored = env.get(imp.id);
    env.importStore.save({
      ...stored,
      sessionIds: stored.sessionIds.filter((id) => id !== writer.id),
      topics: stored.topics.map((t) => ({ ...t, run: null, writerSessionId: null })),
    });
    const before = env.sessions.list({ projectId: "p1" }).length;
    env.restart();
    await env.imports.tickAll();

    expect(env.sessions.list({ projectId: "p1" })).toHaveLength(before);
    const adopted = env.get(imp.id);
    expect(adopted.topics[0]).toMatchObject({ run: { sessionId: writer.id }, attempts: 0 });
    expect(adopted.sessionIds).toContain(writer.id);
    // The adopted writer hands in its draft as usual.
    await write(env, imp, "t1");
    expect(env.get(imp.id).topics[0]?.stage).toBe("check");
  });

  it("leaves a stopped import stopped, and rebuilds every import from the event log", async () => {
    const imp = await writing(env);
    const view = await env.imports.stopImport("p1", imp.id);
    expect(view.import.state).toBe("stopped");
    const starts = env.starts.length;
    env.restart();
    await env.imports.tickAll();
    expect(env.get(imp.id)).toMatchObject({ state: "stopped", resumeTo: "working" });
    expect(env.starts).toHaveLength(starts);

    // The projection is the last event of each import: replaying the log gives the same rows.
    const logged = env.store
      .listAfter(0, 10_000)
      .filter((e) => e.type === "context.import.updated")
      .map((e) => (e.payload as { import: { id: string } }).import);
    const last = logged.filter((i) => i.id === imp.id).at(-1);
    const stopped = env.get(imp.id);
    expect(last).toEqual(stopped);
    // `halt` on a stopped import returns it unchanged, so a repeated stop writes no event.
    expect(halt(stopped, "stopped", "again", new Date())).toBe(stopped);
    const events = logged.length;
    await env.imports.stopImport("p1", imp.id);
    expect(
      env.store.listAfter(0, 10_000).filter((e) => e.type === "context.import.updated"),
    ).toHaveLength(events);
  });
});
