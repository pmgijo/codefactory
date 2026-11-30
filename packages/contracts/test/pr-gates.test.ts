import { describe, expect, it } from "vitest";
import {
  EventEnvelope,
  githubPrId,
  PR_GATE_REVISES_MAX,
  PrAllowFindingRequest,
  PrGateRecord,
  PrGateStanding,
  PrGateState,
  PrGatesResponse,
  prGateRecordId,
} from "../src";
import { ts } from "./fixtures";

/** Gates on a session's pull request (§9): the record, its event and the HTTP shapes. */

const roundTrip = <T>(schema: { parse: (v: unknown) => T }, value: unknown): T =>
  schema.parse(JSON.parse(JSON.stringify(schema.parse(value))));

const finding = {
  key: "suppression:abc",
  rule: "suppression" as const,
  path: "src/a.ts",
  line: 12,
  text: "// @ts-ignore",
};

const full = {
  id: "p1:42",
  projectId: "p1",
  number: 42,
  gates: [
    {
      command: "pnpm test",
      name: "Tests",
      kind: "tests" as const,
      source: "pr" as const,
      head: "abc1234",
      status: "failed" as const,
      exitCode: 1,
      outputTail: "1 failed",
      at: ts,
    },
  ],
  diffRules: { head: "abc1234", findings: [finding], unchecked: [], partial: false, at: ts },
  allowances: [
    {
      key: finding.key,
      rule: finding.rule,
      path: finding.path,
      text: finding.text,
      by: "user" as const,
      reason: "A known gap in the types",
      at: ts,
    },
  ],
  mergeAllowances: [
    {
      head: "abc1234",
      why: "red" as const,
      detail: "`pnpm test` fails on the head",
      by: "user" as const,
      reason: "Fixed in the next pull request",
      at: ts,
    },
  ],
  revised: { head: "abc1234", sessionId: "s1", at: ts },
  revises: 1,
  review: { sessionId: "r1", head: "abc1234", at: ts },
  createdAt: ts,
  updatedAt: ts,
};

describe("the gates of a session's pull request", () => {
  it("round-trips a record, and fills an empty one's defaults", () => {
    expect(roundTrip(PrGateRecord, full)).toEqual(full);
    const empty = { id: "p1:7", projectId: "p1", number: 7, createdAt: ts, updatedAt: ts };
    expect(roundTrip(PrGateRecord, empty)).toEqual({
      ...empty,
      gates: [],
      diffRules: null,
      allowances: [],
      mergeAllowances: [],
      revised: null,
      revises: 0,
      review: null,
    });
    expect(PrGateRecord.safeParse({ ...empty, number: 0 }).success).toBe(false);
    // A merge allowance is a person's, covers a head, and says why with a reason.
    const merge = full.mergeAllowances[0];
    for (const bad of [{ by: "agent" }, { reason: "  " }, { head: "" }, { why: "other" }]) {
      const record = { ...full, mergeAllowances: [{ ...merge, ...bad }] };
      expect(PrGateRecord.safeParse(record).success).toBe(false);
    }
    // A stored record from before merge allowances existed reads with none.
    const { mergeAllowances: _omitted, ...older } = full;
    expect(PrGateRecord.parse(older).mergeAllowances).toEqual([]);
    // Only a person allows a finding.
    const byAgent = { ...full, allowances: [{ ...full.allowances[0], by: "agent" }] };
    expect(PrGateRecord.safeParse(byAgent).success).toBe(false);
  });

  it("is keyed by the pull request, with the id the pull request's own routes use", () => {
    expect(prGateRecordId("p1", 42)).toBe("p1:42");
    expect(prGateRecordId("p1", 42)).toBe(githubPrId("p1", 42));
    expect(PR_GATE_REVISES_MAX).toBe(3);
  });

  it("round-trips as its persisted event, whose name isn't one of GitHub's `pr.` events", () => {
    const event = roundTrip(EventEnvelope, {
      seq: 1,
      sessionId: null,
      ts,
      type: "pr_gates.updated",
      payload: { record: full },
    });
    expect(event.type === "pr_gates.updated" && event.payload.record).toEqual(full);
    expect(event.type.startsWith("pr.")).toBe(false);
  });

  it("round-trips where the gates stand, and the response", () => {
    expect(PrGateState.options).toEqual(["off", "waiting", "running", "passed", "failed"]);
    const standing = { state: "waiting" as const, head: "abc1234", detail: "Waiting for its turn" };
    expect(roundTrip(PrGateStanding, standing)).toEqual(standing);
    const off = { state: "off" as const, head: null, detail: null };
    expect(roundTrip(PrGatesResponse, { record: null, standing: off })).toEqual({
      record: null,
      standing: off,
    });
    expect(roundTrip(PrGatesResponse, { record: full, standing }).record).toEqual(full);
    expect(PrGateStanding.safeParse({ ...standing, state: "green" }).success).toBe(false);
  });

  it("takes an allowance with a reason, as the factory's does", () => {
    const req = { key: finding.key, reason: "  A known gap  " };
    expect(PrAllowFindingRequest.parse(req)).toEqual({ key: finding.key, reason: "A known gap" });
    expect(PrAllowFindingRequest.safeParse({ key: finding.key, reason: " " }).success).toBe(false);
  });
});
