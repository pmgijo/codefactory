import { describe, expect, it } from "vitest";
import { agentPrompt, type PromptProject, type PromptSession } from "../src/mcp/prompt";

/** Clarify in Assisted and Manual (§16.4 of the gated flows): ask in the session, from an issue. */

const session = (over: Partial<PromptSession> = {}): PromptSession => ({
  role: "agent",
  startedBy: { kind: "user" },
  worktreePath: "/wt/abcd",
  autonomy: "auto",
  issue: { number: 140, url: "https://github.com/acme/app/issues/140" },
  ...over,
});
const project = (autonomyMode: NonNullable<PromptProject>["autonomyMode"]): PromptProject => ({
  kind: "github",
  autonomyMode,
});
const CLARIFY = /This session starts from issue #140\. If it asks for a new or changed feature/;

describe("Clarify in a session that starts from an issue", () => {
  it("asks the user in the session in Assisted and Manual projects", () => {
    for (const mode of ["assisted", "manual"] as const) {
      const text = agentPrompt(session(), project(mode));
      expect(text).toMatch(CLARIFY);
      expect(text).toMatch(/ask the user the rest in one `ask_user` question/);
      expect(text).toMatch(/isn't labelled `codefactory-mechanical`/);
    }
  });

  it("says nothing without an issue, outside GitHub, or where the factory interviews", () => {
    expect(agentPrompt(session({ issue: null }), project("assisted"))).not.toMatch(CLARIFY);
    expect(agentPrompt(session(), { kind: "local", autonomyMode: "assisted" })).not.toMatch(
      CLARIFY,
    );
    for (const mode of ["software_factory", "dark_factory"] as const)
      expect(agentPrompt(session(), project(mode))).not.toMatch(CLARIFY);
    expect(agentPrompt(session(), { kind: "github" })).not.toMatch(CLARIFY);
  });
});
