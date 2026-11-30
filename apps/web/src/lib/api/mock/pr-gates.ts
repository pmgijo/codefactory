import type { PrGatesResponse } from "@codefactory/contracts";

/**
 * The gates of the mock's pull requests (`GET /api/prs/:id/gates`): PR 58 is red (the merge
 * refuses it), PR 57 is still running its gates, and any other has passed. The numbers are the
 * fixtures' (`fixtures/github.ts`).
 */

const AT = "2026-11-30T10:00:00.000Z";

const result = (head: string, status: "passed" | "failed") => ({
  command: "pnpm test",
  name: "Tests",
  kind: "tests" as const,
  source: "pr" as const,
  head,
  status,
  exitCode: status === "passed" ? 0 : 1,
  durationMs: 41_000,
  at: AT,
});

const record = (
  id: string,
  head: string,
  status: "passed" | "failed",
): NonNullable<PrGatesResponse["record"]> => {
  const [projectId = "", number = "0"] = id.split(":");
  return {
    id,
    projectId,
    number: Number(number),
    gates: [result(head, status)],
    diffRules: { head, findings: [], unchecked: [], partial: false, at: AT },
    allowances: [],
    mergeAllowances: [],
    revised: null,
    revises: 0,
    review: null,
    createdAt: AT,
    updatedAt: AT,
  };
};

export function mockPrGates(id: string): PrGatesResponse {
  if (id.endsWith(":58")) {
    return {
      record: record(id, "4b1c9e2", "failed"),
      standing: { state: "failed", head: "4b1c9e2", detail: "`Tests` failed (exit 1)." },
    };
  }
  if (id.endsWith(":57")) {
    return {
      record: null,
      standing: { state: "running", head: "e41b0a7", detail: "Running Tests" },
    };
  }
  return {
    record: record(id, "9d3f001", "passed"),
    standing: { state: "passed", head: "9d3f001", detail: null },
  };
}
