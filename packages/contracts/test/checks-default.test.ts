import { describe, expect, it } from "vitest";
import {
  AUTONOMY_MODES,
  AutonomyLevel,
  checksLoopByDefault,
  INBOX_ANSWER_KINDS,
  InboxItem,
  InboxItemKind,
  inboxWaitsOnYou,
} from "../src";
import { sampleInboxItem } from "./fixtures";

/**
 * Gates in Assisted and Manual (§9 Gates): which new sessions keep going until checks pass
 * when their start doesn't say, and the inbox item of a session that stopped with checks failing.
 */

describe("keep going until checks pass, by default", () => {
  it("is on in an Assisted project and off in a Manual one", () => {
    expect(checksLoopByDefault("assisted", "auto")).toBe(true);
    expect(checksLoopByDefault("manual", "auto")).toBe(false);
  });

  it("is never on at Read-only, where the agent can't fix what fails", () => {
    for (const mode of AUTONOMY_MODES) {
      expect(checksLoopByDefault(mode, "read_only"), mode).toBe(false);
    }
    for (const level of AutonomyLevel.options.filter((l) => l !== "read_only")) {
      expect(checksLoopByDefault("assisted", level), level).toBe(true);
    }
  });

  it("leaves the factory modes alone: the factory sets it for the sessions it starts", () => {
    expect(checksLoopByDefault("software_factory", "auto")).toBe(false);
    expect(checksLoopByDefault("dark_factory", "full")).toBe(false);
  });
});

describe("the inbox item of a session stopped with checks failing", () => {
  it("is a kind of its own, and round-trips", () => {
    expect(InboxItemKind.options).toContain("checks_stopped");
    const item = {
      ...sampleInboxItem,
      id: "inbox:s1:checks-stopped",
      kind: "checks_stopped" as const,
      notify: "failure" as const,
      sessionId: "s1",
      title: "2 checks still fail after 3 rounds",
      body: "`pnpm test` failed (exit 1).",
    };
    expect(InboxItem.parse(JSON.parse(JSON.stringify(InboxItem.parse(item))))).toEqual(
      InboxItem.parse(item),
    );
  });

  it("is a notice, not a question: a bulk dismiss may take it", () => {
    expect(INBOX_ANSWER_KINDS).not.toContain("checks_stopped");
    const notice = { kind: "checks_stopped" as const, priority: "normal" as const };
    expect(inboxWaitsOnYou({ ...notice, notify: "failure" })).toBe(false);
  });
});
