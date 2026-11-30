import type { ProjectCheck } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { ServiceError } from "../src/services/errors";
import { prGatesInboxId } from "../src/services/pr-gates/revise";
import { createPrGatesEnv, type PrGatesEnv } from "./support/pr-gates-env";

/**
 * What happens when the gates of a session's pull request fail (§9): the failures go back to
 * the session once per head, a person may allow a finding, and after three heads in a row the
 * person hears instead.
 */

let p: PrGatesEnv;
afterEach(async () => {
  await p?.close();
});

const TESTS: ProjectCheck = { command: "pnpm test", name: "Tests", kind: "tests", stage: "pr" };

const standing = (number: number) => p.gates.view(p.id(number)).standing;
const record = (number: number) => p.gates.view(p.id(number)).record;
const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof ServiceError ? error.code : String(error);
  }
  return null;
};

/** A head whose only change adds a suppression to `src/a.ts`. */
const SUPPRESSED = {
  files: [
    {
      path: "src/a.ts",
      status: "modified",
      patch: "@@ -1,1 +1,2 @@\n export const a = 1;\n+// @ts-ignore",
      changes: 1,
    },
  ],
  complete: true,
};

describe("a failing gate of a session's pull request", () => {
  it("goes back to the session once per head, with the end of its output", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    p.worktreeAt = "head1";
    p.exits["pnpm test"] = 1;
    await p.push(7, "head1");
    expect(standing(7)).toMatchObject({ state: "failed", head: "head1" });
    expect(p.sent).toHaveLength(1);
    expect(p.sent[0]?.sessionId).toBe(s.id);
    const text = p.sent[0]?.text ?? "";
    expect(text).toContain("your pull request #7 at head1");
    expect(text).toContain("`Tests` failed (exit 1).");
    expect(text).toContain("pnpm test found 1 problem");
    expect(text).toContain("push with `create_pull_request`");
    expect(record(7)).toMatchObject({ revised: { head: "head1", sessionId: s.id }, revises: 1 });
    // The same head again sends nothing more.
    await p.push(7, "head1");
    expect(p.sent).toHaveLength(1);
    // The fix is pushed: the new head passes, the count starts again, nothing is sent.
    p.worktreeAt = "head2";
    p.exits["pnpm test"] = 0;
    await p.push(7, "head2");
    expect(standing(7).state).toBe("passed");
    expect(p.sent).toHaveLength(1);
    expect(record(7)?.revises).toBe(0);
  });

  it("stops being sent back after three heads in a row, and the person hears once", async () => {
    p = createPrGatesEnv([TESTS]);
    const s = p.session(7);
    p.exits["pnpm test"] = 1;
    for (const head of ["head1", "head2", "head3"]) {
      p.worktreeAt = head;
      await p.push(7, head);
    }
    expect(p.sent).toHaveLength(3);
    expect(p.env.inbox.find(prGatesInboxId(p.id(7)))).toBeUndefined();
    p.worktreeAt = "head4";
    await p.push(7, "head4");
    expect(p.sent).toHaveLength(3);
    const item = p.env.inbox.find(prGatesInboxId(p.id(7)));
    expect(item).toMatchObject({
      kind: "checks_stopped",
      status: "open",
      notify: "failure",
      sessionId: s.id,
      pr: { number: 7 },
      title: "Pull request gates still fail: #7 Add the counter",
    });
    expect(item?.body).toContain("failed on 3 heads in a row");
    expect(item?.body).toContain("Tests failed (exit 1)");
    // A head that passes closes it and starts the count again.
    p.worktreeAt = "head5";
    p.exits["pnpm test"] = 0;
    await p.push(7, "head5");
    expect(p.env.inbox.find(prGatesInboxId(p.id(7)))).toMatchObject({ status: "resolved" });
    expect(record(7)?.revises).toBe(0);
  });
});

describe("a finding of the diff rules on a session's pull request", () => {
  it("fails the gates and goes back to the session, with no gate defined at all", async () => {
    p = createPrGatesEnv([]);
    p.session(7);
    p.worktreeAt = "head1";
    p.patches.head1 = SUPPRESSED;
    await p.push(7, "head1");
    expect(p.ran).toEqual([]);
    expect(record(7)?.diffRules?.findings).toMatchObject([
      { rule: "suppression", path: "src/a.ts", line: 2, text: "// @ts-ignore" },
    ]);
    expect(standing(7).state).toBe("failed");
    expect(p.sent).toHaveLength(1);
    expect(p.sent[0]?.text).toContain("- `src/a.ts:2`: a new suppression (`// @ts-ignore`)");
    expect(p.sent[0]?.text).toContain("only a person can allow it");
  });

  it("passes once a person allows it, and only that exact finding", async () => {
    p = createPrGatesEnv([]);
    p.session(7);
    p.worktreeAt = "head1";
    p.patches.head1 = SUPPRESSED;
    await p.push(7, "head1");
    const key = record(7)?.diffRules?.findings[0]?.key as string;
    const after = p.gates.allow(p.id(7), { key, reason: "A known gap in the types" });
    expect(after.record?.allowances).toMatchObject([
      {
        key,
        rule: "suppression",
        path: "src/a.ts",
        by: "user",
        reason: "A known gap in the types",
      },
    ]);
    expect(after.standing.state).toBe("passed");
    expect(after.standing.detail).toContain("1 finding allowed by a person");
    // Allowed already, an unknown finding, and a pull request that isn't open are refused.
    const allow = (k: string) => code(() => p.gates.allow(p.id(7), { key: k, reason: "x" }));
    expect(allow(key)).toBe("finding_allowed");
    expect(allow("nope")).toBe("finding_not_found");
    await p.push(7, "head1", { state: "merged" });
    expect(allow(key)).toBe("no_open_pr");
    expect(code(() => p.gates.view("not-an-id"))).toBe("invalid_pr_id");
  });

  it("needs its own allowance when the line changes on a later head", async () => {
    p = createPrGatesEnv([]);
    p.session(7);
    p.worktreeAt = "head1";
    p.patches.head1 = SUPPRESSED;
    await p.push(7, "head1");
    const key = record(7)?.diffRules?.findings[0]?.key as string;
    p.gates.allow(p.id(7), { key, reason: "A known gap" });
    expect(standing(7).state).toBe("passed");
    // The next head changes the suppressed line: that is another finding.
    p.worktreeAt = "head2";
    const file = SUPPRESSED.files[0] as (typeof SUPPRESSED.files)[number];
    p.patches.head2 = {
      complete: true,
      files: [{ ...file, patch: `${file.patch} because reasons` }],
    };
    await p.push(7, "head2");
    expect(record(7)?.diffRules?.findings[0]?.key).not.toBe(key);
    expect(standing(7).state).toBe("failed");
    expect(p.sent).toHaveLength(2);
  });
});
