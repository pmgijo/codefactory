import type { ItemOf } from "@codefactory/contracts";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { prReviewPrompt } from "@/components/github/pr-actions";
import { ApprovalCard } from "@/components/thread/cards/approval-card";
import { renderWithClient } from "./utils";

describe("pull request agent review", () => {
  it("explains read-only restrictions and how to continue after a denied command", () => {
    const prompt = prReviewPrompt({
      number: 12,
      title: "Fix an issue",
      headBranch: "fix",
      baseBranch: "main",
      url: "https://github.com/example/repo/pull/12",
      body: "",
    });
    expect(prompt).toContain("don't use shell variables, command substitution");
    expect(prompt).toContain("continue with simpler read-only searches");
    expect(prompt).toContain("rather than giving an unsupported verdict");
  });

  it("shows why policy denied an action without claiming the user cancelled it", () => {
    const item: ItemOf<"approval_request"> = {
      id: "approval-1",
      kind: "approval_request",
      status: "declined",
      requestId: "request-1",
      action: "command",
      title: "Run command",
      reason: "Command substitution is not allowed in a read-only session.",
      options: ["allow_once", "deny"],
      decision: "deny",
      decidedBy: "policy",
    };
    renderWithClient(<ApprovalCard item={item} sessionId="session-1" />);
    expect(screen.getByText("Denied by policy")).toBeTruthy();
    expect(screen.getByText(item.reason ?? "")).toBeTruthy();
    expect(screen.getByText("The policy denied this action; you did not cancel it.")).toBeTruthy();
  });
});
