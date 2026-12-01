import { describe, expect, it } from "vitest";
import { agentPrompt, type PromptSession } from "../src/mcp/prompt";

/** Planned work in Assisted and Manual (§16.4 of the gated flows): the plan waits for the user. */

const session = (over: Partial<PromptSession> = {}): PromptSession => ({
  role: "agent",
  startedBy: { kind: "user" },
  worktreePath: "/wt/abcd",
  autonomy: "auto",
  issue: { number: 140, url: "https://github.com/acme/app/issues/140" },
  ...over,
});
const PLAN = /too large to build and review in one go[\s\S]*build nothing until they do/;

describe("a planned feature in a session that starts from an issue", () => {
  it("asks the user to approve the plan in Assisted and Manual projects", () => {
    for (const autonomyMode of ["assisted", "manual"] as const) {
      expect(agentPrompt(session(), { kind: "github", autonomyMode })).toMatch(PLAN);
    }
  });

  it("says nothing where Clarify doesn't apply", () => {
    const assisted = { kind: "github", autonomyMode: "assisted" } as const;
    expect(agentPrompt(session({ issue: null }), assisted)).not.toMatch(PLAN);
    expect(agentPrompt(session(), { kind: "github", autonomyMode: "dark_factory" })).not.toMatch(
      PLAN,
    );
  });
});
