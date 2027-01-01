import { StudioParity, type StudioParityItem } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import {
  checksToRun,
  keepCheck,
  restoreStopped,
  settleTry,
} from "../src/services/studio/parity-result";

/** A capability's compare settles check by check: what finished is never lost, a failure stops. */

const item = (id: string, contractId = ""): StudioParityItem =>
  ({ id, subject: id, kind: "rule", result: "matches", contractId }) as StudioParityItem;
const entry = (over: Partial<StudioParity> = {}) =>
  StudioParity.parse({
    capabilityId: "c1",
    status: "checking",
    startedAt: "2026-12-31T04:00:00.000Z",
    ...over,
  });
const keys = [
  { key: "contract:v", name: "Valuation order" },
  { key: "main", name: "The business rules" },
];

describe("a capability's compare, check by check", () => {
  it("keeps the finished check's points and fails with the reason when one check fails", () => {
    const got = settleTry(
      entry({ items: [item("old-call", "v")] }),
      keys,
      new Map([
        ["main", { ok: true as const, items: [item("rule")] }],
        ["contract:v", { ok: false as const, error: "Timed out" }],
      ]),
      "2026-12-31T04:05:00.000Z",
    );
    expect(got.status).toBe("failed");
    expect(got.items.map((i) => i.id)).toEqual(["old-call", "rule"]);
    expect(got.failed).toEqual([
      { check: "contract:v", name: "Valuation order", error: "Timed out" },
    ]);
    expect(got.error).toBe("Timed out");
  });

  it("asks a failed check again only on Retry, and is done once it passes", () => {
    const failed = [{ check: "contract:v", name: "Valuation order", error: "Timed out" }];
    expect([...checksToRun(failed, keys, "skip-failed")]).toEqual(["main"]);
    expect([...checksToRun(failed, keys, "only-failed")]).toEqual(["contract:v"]);
    // A failure from before checks were told apart stands for all of them.
    const all = [{ check: "all", name: "The compare", error: "ENOENT" }];
    expect(checksToRun(all, keys, "skip-failed").size).toBe(0);
    expect(checksToRun(all, keys, "only-failed").size).toBe(2);
    const passed = settleTry(
      entry({ items: [item("rule")], failed }),
      keys,
      new Map([["contract:v", { ok: true as const, items: [item("call", "v")] }]]),
      "2026-12-31T04:06:00.000Z",
    );
    expect(passed).toMatchObject({ status: "done", failed: [], error: null });
    expect(passed.items.map((i) => i.id)).toEqual(["call", "rule"]);
  });

  it("puts a stopped capability back as it was before the run", () => {
    const at = "2026-12-31T04:07:00.000Z";
    expect(restoreStopped(entry({ before: "done" }), at)).toMatchObject({
      status: "done",
      error: null,
    });
    expect(
      restoreStopped(
        entry({
          before: "failed",
          error: "Timed out",
          failed: [{ check: "main", name: "x", error: "Timed out" }],
        }),
        at,
      ),
    ).toMatchObject({ status: "failed", error: "Timed out" });
    expect(restoreStopped(entry(), at)).toMatchObject({
      status: "failed",
      error: "Stopped before it finished",
      failed: [],
    });
  });

  it("saves each finished part at once, and a restart keeps it with the earlier results", () => {
    const old = (id: string, chunk: number) => ({ ...item(id), chunk });
    const running = entry({
      status: "checking",
      before: "done",
      finishedAt: "2026-12-30T04:00:00.000Z",
      items: [old("a-old", 0), old("b-old", 1)],
      covered: ["R1", "R2"],
      same: ["R1"],
    });
    const part = { key: "main:0", name: "The business rules, part 1 of 2", rules: ["R1"] };
    const kept = keepCheck(running, part, { ok: true, items: [old("a-new", 0)], same: [] });
    // Part 1's new points replace its old ones; part 2's earlier points stay on show.
    expect(kept.items.map((i) => i.id)).toEqual(["b-old", "a-new"]);
    expect(kept.same).toEqual([]);
    expect(kept.status).toBe("checking");
    // The server stops: the entry goes back to done, with the part that landed kept.
    const back = restoreStopped(kept, "2027-01-02T06:00:00.000Z");
    expect(back.status).toBe("done");
    expect(back.items.map((i) => i.id)).toEqual(["b-old", "a-new"]);
  });
});
