import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImportEnv, type ImportEnv } from "./support/import-env";
import { check, DRAFT, FINDING, write, writing } from "./support/import-steps";

/**
 * The Check stage of a site import (§12.7): a separate agent compares each draft with its source
 * pages. A failed check goes back to the writer once; a second failure goes to the person with
 * the reasons. A stage whose agent never hands in its result fails, and can be retried.
 */

let env: ImportEnv;
beforeEach(() => {
  env = createImportEnv();
});
afterEach(() => env.close());

const SLUG = "policies/topic-1";
const inboxOf = (id: string) => env.inbox.find(`inbox:context-import:${id}`);

describe("site import check", () => {
  it("sends a failed check back to the writer once, then accepts the revision", async () => {
    const imp = await writing(env);
    const writer = await write(env, imp, "t1", { ...DRAFT, body: "Because fraud is common." });
    const checker = await check(env, imp, "t1", "fail");

    // Back with the writer, with the findings; nothing is under review yet.
    expect(env.get(imp.id).topics[0]).toMatchObject({
      stage: "write",
      round: 1,
      check: { verdict: "fail", round: 0, findings: [FINDING] },
      run: { sessionId: writer.id },
    });
    expect(env.drafts.list("p1").drafts).toEqual([]);
    const revise = env.messages.find((m) => m.sessionId === writer.id)?.text ?? "";
    expect(revise).toContain("The checker refused your draft");
    expect(revise).toContain("invented: The pages give no reason for the limit.");
    expect(revise).toContain("This is the only revision");

    // The same writer revises; the same checker is asked to check the whole draft again.
    await write(env, imp, "t1");
    expect(env.get(imp.id).topics[0]).toMatchObject({
      stage: "check",
      run: { sessionId: checker.id },
    });
    expect(env.messages.find((m) => m.sessionId === checker.id)?.text).toContain(
      "The writer revised the draft",
    );
    expect(env.starts).toHaveLength(4);

    await check(env, imp, "t1", "pass");
    expect(env.get(imp.id)).toMatchObject({
      state: "finished",
      topics: [{ stage: "review", round: 1, check: { verdict: "pass", round: 1 } }],
    });
    const [draft] = env.drafts.list("p1").drafts;
    expect(draft).toMatchObject({ slug: SLUG, check: { verdict: "pass" } });
    expect(env.drafts.get("p1", SLUG).contents).not.toContain("fraud is common");
  });

  it("hands a draft that fails its check twice to the person, with the reasons", async () => {
    const imp = await writing(env);
    await write(env, imp, "t1");
    await check(env, imp, "t1", "fail");
    await write(env, imp, "t1");
    await check(env, imp, "t1", "fail");

    // No third round: it waits for the person, marked as failed, and is still not in the library.
    expect(env.get(imp.id)).toMatchObject({
      state: "finished",
      topics: [{ stage: "review", round: 1, check: { verdict: "fail", round: 1 } }],
    });
    expect(env.drafts.get("p1", SLUG).draft.check).toMatchObject({
      verdict: "fail",
      findings: [FINDING],
    });
    expect(env.context.library("p1").docs).toEqual([]);
    expect(env.imports.list("p1").imports[0]).toMatchObject({ needsYou: 1 });
    expect(inboxOf(imp.id)).toMatchObject({ status: "open", notify: "needs_you" });
    expect(inboxOf(imp.id)?.body).toContain("1 of them failed their check");

    // The person decides: rejecting it closes what waited on them.
    env.drafts.reject("p1", SLUG);
    expect(env.get(imp.id).topics[0]?.decision).toBe("rejected");
    expect(env.imports.list("p1").imports[0]).toMatchObject({ needsYou: 0 });
    expect(inboxOf(imp.id)?.status).toBe("resolved");
  });

  it("nudges an agent that ends its turn without its result, then fails the topic", async () => {
    const imp = await writing(env);
    const writer = env.sessionOf(imp.id, { stage: "write", topicId: "t1" });
    for (const attempts of [1, 2]) {
      env.endTurn(writer.id);
      await env.imports.tick(imp.id);
      expect(env.get(imp.id).topics[0]).toMatchObject({
        stage: "write",
        attempts,
        run: { sessionId: writer.id },
      });
    }
    expect(env.messages.filter((m) => m.sessionId === writer.id).map((m) => m.text)).toEqual([
      expect.stringContaining("Your turn ended without `submit_context_draft`"),
      expect.stringContaining("Your turn ended without `submit_context_draft`"),
    ]);

    env.endTurn(writer.id);
    await env.imports.tick(imp.id);
    expect(env.get(imp.id)).toMatchObject({
      state: "finished",
      topics: [
        { stage: "failed", reason: "The writer stopped 3 times without submitting a draft" },
      ],
    });
    expect(inboxOf(imp.id)?.body).toContain("1 topic without a draft");

    // The person retries the topic: a new writer starts, since the old session is put away.
    await env.imports.retry("p1", imp.id, "t1");
    const again = env.get(imp.id);
    expect(again).toMatchObject({ state: "working", topics: [{ stage: "write", attempts: 0 }] });
    expect(again.topics[0]?.run?.sessionId).not.toBe(writer.id);
    await write(env, imp, "t1");
    await check(env, imp, "t1", "pass");
    expect(env.get(imp.id).topics[0]).toMatchObject({ stage: "review", reason: null });
  });

  it("starts a new checker when the first one died, and keeps the draft", async () => {
    const imp = await writing(env);
    await write(env, imp, "t1");
    const first = env.sessionOf(imp.id, { stage: "check", topicId: "t1" });
    env.endTurn(first.id, { message: "The model returned an error", kind: "fatal" });
    await env.imports.tick(imp.id);

    const second = env.sessionOf(imp.id, { stage: "check", topicId: "t1" });
    expect(second.id).not.toBe(first.id);
    expect(env.get(imp.id).topics[0]).toMatchObject({ stage: "check", attempts: 1 });
    // The dead session can no longer hand anything in.
    await expect(
      env.imports.submitCheck(first.id, { verdict: "pass", findings: [] }),
    ).rejects.toMatchObject({ code: "context_import_not_yours" });
    await check(env, imp, "t1", "pass");
    expect(env.drafts.list("p1").drafts.map((d) => d.slug)).toEqual([SLUG]);
  });
});
