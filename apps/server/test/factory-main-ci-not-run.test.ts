import type { Octokit } from "@octokit/rest";
import { afterEach, describe, expect, it } from "vitest";
import { isNotStartedMessage, notStartedRuns } from "../src/services/factory/checks-not-run";
import { mainCiFailedInboxId, mainCiNotRunInboxId } from "../src/services/factory/intake";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

/**
 * GitHub marks jobs it never started (billing, a spending limit) as failed; these are reported
 * separately from checks that ran and failed.
 */

const BILLING =
  "The job was not started because recent account payments have failed or your spending limit needs to be increased.";

describe("checks GitHub never started", () => {
  it("are told apart by their annotation", () => {
    expect(isNotStartedMessage(BILLING)).toBe(true);
    expect(isNotStartedMessage("  the job was not started because ...")).toBe(true);
    expect(isNotStartedMessage("Process completed with exit code 1.")).toBe(false);
    expect(isNotStartedMessage(null)).toBe(false);
  });

  it("count only when every annotation says so; unreadable ones stay failures", async () => {
    const annotations: Record<number, string[] | Error> = {
      1: [BILLING],
      2: [BILLING, "Process completed with exit code 1."],
      3: new Error("not found"),
    };
    const o = {
      rest: {
        checks: {
          listAnnotations: async ({ check_run_id }: { check_run_id: number }) => {
            const a = annotations[check_run_id];
            if (a instanceof Error) throw a;
            return { data: (a ?? []).map((message) => ({ message })) };
          },
        },
      },
    } as unknown as Octokit;
    const run = (id: number, name: string, conclusion: string | null, count = 1) => ({
      id,
      name,
      status: "completed",
      conclusion,
      output: { annotations_count: count },
    });
    const names = await notStartedRuns(o, { owner: "acme", repo: "app" }, [
      run(1, "Detect changes", "failure"),
      run(2, "test", "failure"),
      run(3, "lint", "failure"),
      run(4, "build", "skipped"),
      run(5, "e2e", "failure", 0),
    ]);
    expect(names).toEqual(["Detect changes"]);
  });
});

describe("intake of failed checks on the default branch", () => {
  let env: FactoryEnv;
  afterEach(() => env?.close());
  const s = factorySteps(() => env);
  const filed = () => env.gh.issues.filter((i) => i.title.startsWith("Fix failing"));
  const failedCheckItems = () =>
    env.factory.data.items(env.project.id).filter((i) => i.source === "failed_check");

  it.each([true, false])(
    "reports failures without filing or starting work (legacy setting %s)",
    async (legacy) => {
      env = createFactoryEnv();
      s.enable("software_factory", { tuning: { fixFailingMain: legacy } });
      const loop = env.factory.data.loopOrNew(env.project.id);
      env.factory.data.saveLoop({ ...loop, seenFailedShas: ["red1"] });
      env.gh.main = { sha: "red1", checks: "failure", failed: ["test"] };
      await s.tick();
      const note = env.inbox.find(mainCiFailedInboxId(env.project.id));
      expect(note).toMatchObject({
        status: "open",
        notify: "needs_you",
        title: "CI failed on the default branch",
      });
      expect(note?.body).toContain("red1: test");
      await s.tick();
      expect(env.inbox.find(mainCiFailedInboxId(env.project.id))?.updatedAt).toBe(note?.updatedAt);
      expect(filed()).toEqual([]);
      expect(failedCheckItems()).toEqual([]);
      expect(env.starts).toEqual([]);
    },
  );

  it("files nothing for checks that never started, and says so in the inbox", async () => {
    env = createFactoryEnv();
    s.enable("software_factory");
    env.gh.main = { sha: "blocked", checks: "none", failed: [], notRun: ["Detect changes"] };
    await s.tick();
    await s.tick();
    expect(filed()).toEqual([]);
    expect(failedCheckItems()).toEqual([]);
    const note = env.inbox.find(mainCiNotRunInboxId(env.project.id));
    expect(note?.title).toBe("CI on the default branch didn't run");
    expect(note?.body).toContain("Detect changes on blocked");
  });

  it("updates for a new failure, resolves on green, and reports a later failure on the same head", async () => {
    env = createFactoryEnv();
    s.enable();
    env.gh.main = { sha: "red2", checks: "failure", failed: ["test"] };
    await s.tick();
    const id = mainCiFailedInboxId(env.project.id);
    const first = env.inbox.get(id);
    env.inbox.close(first, "dismissed", null);
    await s.tick();
    expect(env.inbox.get(id).status).toBe("dismissed");
    env.gh.main = { sha: "red3", checks: "failure", failed: ["lint"] };
    await s.tick();
    expect(env.inbox.get(id)).toMatchObject({ status: "open" });
    expect(env.inbox.get(id).body).toContain("red3: lint");
    env.gh.main = { sha: "red3", checks: "success", failed: [] };
    await s.tick();
    expect(env.inbox.get(id).status).toBe("resolved");
    env.gh.main = { sha: "red3", checks: "failure", failed: ["lint"] };
    await s.tick();
    expect(env.inbox.get(id).status).toBe("open");
    expect(filed()).toEqual([]);
    expect(failedCheckItems()).toEqual([]);
  });
});
