import { StudioParity, type StudioParityItem } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { checksToRun, restoreStopped, settleTry } from "../src/services/studio/parity-result";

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
});
