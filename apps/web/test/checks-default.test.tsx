import type { InboxItem, ProviderCapabilities, ProviderInfo } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { groupInbox } from "@/lib/inbox";
import {
  buildStartRequest,
  type DraftDefaults,
  emptyChoice,
  resolveDraftChoice,
} from "@/lib/new-session";

/**
 * Gates in Assisted and Manual (§9 Gates): the New session draft starts with "Keep going until
 * checks pass" on in an Assisted project, as the server does, and a session that stopped with
 * checks failing has its own group in the inbox.
 */

const provider: ProviderInfo = {
  id: "fake",
  displayName: "Fake",
  capabilities: { planMode: false, reasoningEffort: false } as ProviderCapabilities,
  models: [{ id: "m", label: "M", efforts: [] }],
};
type Mode = NonNullable<DraftDefaults["project"]>["autonomyMode"];
const defaults = (autonomyMode: Mode): DraftDefaults => ({
  providers: [provider],
  project: {
    defaultProvider: null,
    defaultModel: null,
    defaultEffort: null,
    autonomy: null,
    autonomyMode,
  },
  agent: null,
  defaultAutonomy: "auto",
});
const start = (resolved: ReturnType<typeof resolveDraftChoice>) =>
  buildStartRequest("p1", { text: "Go" }, resolved, "");

describe("keep going until checks pass in a new session's draft, by default", () => {
  it("is on in an Assisted project, and the start says so", () => {
    const resolved = resolveDraftChoice(emptyChoice, defaults("assisted"));
    expect(resolved).toMatchObject({ untilChecksPass: true, untilChecksPassByDefault: true });
    expect(start(resolved)).toMatchObject({ untilChecksPass: true, checkRounds: 3 });
  });

  it("is off in a Manual project, where nothing is sent unless it is switched on", () => {
    const resolved = resolveDraftChoice(emptyChoice, defaults("manual"));
    expect(resolved).toMatchObject({ untilChecksPass: false, untilChecksPassByDefault: false });
    expect(start(resolved)).not.toHaveProperty("untilChecksPass");
    const on = resolveDraftChoice({ ...emptyChoice, untilChecksPass: true }, defaults("manual"));
    expect(start(on)).toMatchObject({ untilChecksPass: true });
  });

  it("sends off outright when it is switched off in an Assisted project", () => {
    // Left out, the server would turn it on: the person's choice has to be said.
    const off = resolveDraftChoice(
      { ...emptyChoice, untilChecksPass: false },
      defaults("assisted"),
    );
    expect(off.untilChecksPass).toBe(false);
    expect(start(off)).toMatchObject({ untilChecksPass: false });
    expect(start(off)).not.toHaveProperty("checkRounds");
  });

  it("is off at Read-only in any project, and then leaves the setting out", () => {
    const readOnly = resolveDraftChoice(
      { ...emptyChoice, autonomy: "read_only" },
      defaults("assisted"),
    );
    expect(readOnly).toMatchObject({ untilChecksPass: false, untilChecksPassByDefault: false });
    expect(start(readOnly)).not.toHaveProperty("untilChecksPass");
  });

  it("is off without a project mode to read (a draft's defaults from before it)", () => {
    const resolved = resolveDraftChoice(emptyChoice, defaults(undefined));
    expect(resolved.untilChecksPass).toBe(false);
    expect(start(resolved)).not.toHaveProperty("untilChecksPass");
  });
});

describe("a session stopped with checks failing, in the inbox", () => {
  const item = {
    id: "inbox:s1:checks-stopped",
    kind: "checks_stopped",
    status: "open",
    priority: "normal",
    notify: "failure",
    title: "1 check still fails: Add the calculator",
    body: "`pnpm test` failed (exit 1).",
    projectId: "p1",
    sessionId: "s1",
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
  } as InboxItem;

  it("has a group of its own, under Problems", () => {
    expect(groupInbox([item]).map((g) => [g.id, g.title])).toEqual([
      ["checks_stopped", "Checks still failing"],
    ]);
    expect(groupInbox([item], "problems")).toHaveLength(1);
    expect(groupInbox([item], "asks")).toEqual([]);
  });
});
