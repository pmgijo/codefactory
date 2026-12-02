import type { Session, SessionSpec } from "@codefactory/contracts";
import { WAITING_SPEC } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { decideSpec, submitSpec } from "../src/services/sessions/spec";

function env(spec: SessionSpec | null) {
  let session = { id: "s1", spec } as Session;
  const sent: string[] = [];
  const deps = {
    repo: {
      get: () => session,
      update: (_id: string, change: (s: Session) => Session) => {
        session = change(session);
        return session;
      },
    },
    send: async (_id: string, req: { input: { text: string } }) => {
      sent.push(req.input.text);
    },
    now: () => new Date("2026-12-02T10:00:00.000Z"),
  };
  return { deps, sent, spec: () => session.spec };
}

const submission = {
  spec: "Add a CSV export",
  acceptanceCriteria: ["Returns text/csv", "Empty: header only"],
};

describe("a session's spec", () => {
  it("is refused when the session wasn't started with Spec first", () => {
    const { deps } = env(null);
    expect(() => submitSpec(deps, "s1", submission)).toThrow(/Spec first isn't on/);
  });

  it("is handed in as proposed, and each hand-in bumps the version", () => {
    const { deps, spec } = env(WAITING_SPEC);
    submitSpec(deps, "s1", submission);
    expect(spec()).toMatchObject({
      state: "proposed",
      version: 1,
      criteria: submission.acceptanceCriteria,
    });
    submitSpec(deps, "s1", { ...submission, spec: "Revised" });
    expect(spec()).toMatchObject({ version: 2, text: "Revised" });
  });

  it("is approved as the person edited it, and the agent is told to build to that", async () => {
    const { deps, sent, spec } = env(WAITING_SPEC);
    submitSpec(deps, "s1", submission);
    await decideSpec(deps, "s1", {
      decision: "approve",
      version: 1,
      text: "Add a CSV export",
      criteria: ["Returns text/csv", "Amounts keep their currency"],
    });
    expect(spec()).toMatchObject({
      state: "approved",
      editedByUser: true,
      approvedAt: expect.any(String),
    });
    expect(sent[0]).toContain("with their edits");
    expect(sent[0]).toContain("2. Amounts keep their currency");
    // Approved: handing in again is refused.
    expect(() => submitSpec(deps, "s1", submission)).toThrow(/already approved/);
  });

  it("refuses a decision on an older version, and sends requested changes", async () => {
    const { deps, sent, spec } = env(WAITING_SPEC);
    submitSpec(deps, "s1", submission);
    await expect(
      decideSpec(deps, "s1", { decision: "request_changes", version: 0, feedback: "x" }),
    ).rejects.toThrow(/changed since it was shown/);
    await decideSpec(deps, "s1", {
      decision: "request_changes",
      version: 1,
      feedback: "Add paging",
    });
    expect(spec()).toMatchObject({ state: "changes_requested", feedback: "Add paging" });
    expect(sent[0]).toContain("Add paging");
    expect(sent[0]).toContain("submit_spec");
  });
});
