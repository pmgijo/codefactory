import type { GateResult, PrGatesResponse } from "@codefactory/contracts";
import { gateResult, railDemoGates } from "./fixtures/rail-demo";

/**
 * The gates of the mock's pull requests (`GET /api/prs/:id/gates`): PR 58 is red (its tests fail,
 * so the merge refuses it), PR 57 is still running its gates, the rail's demo pull requests
 * (`fixtures/rail-demo.ts`) have their own, and any other has passed. The numbers are the
 * fixtures' (`fixtures/github.ts`).
 */

const AT = "2026-11-30T10:00:00.000Z";

const record = (
  id: string,
  results: GateResult[],
  reviewSessionId: string | null = null,
): NonNullable<PrGatesResponse["record"]> => {
  const [projectId = "", number = "0"] = id.split(":");
  const head = results[0]?.head ?? "9d3f001";
  return {
    id,
    projectId,
    number: Number(number),
    gates: results,
    diffRules: { head, findings: [], unchecked: [], partial: false, at: AT },
    allowances: [],
    mergeAllowances: [],
    revised: null,
    revises: 0,
    review: reviewSessionId ? { sessionId: reviewSessionId, head, at: AT } : null,
    createdAt: AT,
    updatedAt: AT,
  };
};

/** The end of PR 58's failing test run. */
const TESTS_OUTPUT = [
  " FAIL  tests/product.spec.ts > product page > focus ring on the size picker",
  "AssertionError: expected 'none' to be '2px solid rgb(37, 99, 235)'",
  " ❯ tests/product.spec.ts:48:31",
  "",
  " Test Files  1 failed | 11 passed (12)",
  "      Tests  3 failed | 140 passed (143)",
].join("\n");

export function mockPrGates(id: string): PrGatesResponse {
  const demo = railDemoGates(id, record);
  if (demo) return demo;
  if (id.endsWith(":58")) {
    const head = "4b1c9e2";
    return {
      record: record(id, [
        gateResult(head, "Lint", "pnpm lint", "passed", 5_800),
        gateResult(head, "Tests", "pnpm test", "failed", 52_300, TESTS_OUTPUT),
        gateResult(head, "Build", "pnpm build", "passed", 17_900),
      ]),
      standing: { state: "failed", head, detail: "`Tests` failed (exit 1)." },
    };
  }
  if (id.endsWith(":57")) {
    return {
      record: null,
      standing: { state: "running", head: "e41b0a7", detail: "Running Tests" },
    };
  }
  return {
    record: record(id, [gateResult("9d3f001", "Tests", "pnpm test", "passed", 41_000)]),
    standing: { state: "passed", head: "9d3f001", detail: null },
  };
}
