import type { ItemOf, Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { continuationOf, failoverHandoffOf } from "@/components/thread/failover-handoff";

// The hand-off notice in a session failover stopped said where the work went, with no way to
// get there, so the person kept typing in the stopped Claude session.

const notice = (code: string | undefined, data: unknown): ItemOf<"notice"> => ({
  id: "n1",
  status: "completed",
  kind: "notice",
  level: "warning",
  message: "Claude stopped working, so CodeFactory continued this work on GitHub Copilot.",
  ...(code ? { code } : {}),
  data: data as never,
});

describe("the failover hand-off in the transcript", () => {
  it("links the notice to the session that continues the work", () => {
    expect(
      failoverHandoffOf(notice("provider_failover", { action: "handed_off", sessionId: "s2" })),
    ).toBe("s2");
    expect(failoverHandoffOf(notice("provider_failover", { action: "no_fallback" }))).toBeNull();
    expect(
      failoverHandoffOf(notice("other", { action: "handed_off", sessionId: "s2" })),
    ).toBeNull();
  });

  it("finds the newest session a hand-off from the stopped one started", () => {
    const made = (id: string, createdAt: string, archivedAt: string | null = null) =>
      ({
        id,
        createdAt,
        archivedAt,
        forkedFrom: { sessionId: "s1", checkpoint: null, kind: "handoff" },
      }) as Session;
    const sessions = [
      made("s2", "2026-12-20T05:00:00.000Z"),
      made("s3", "2026-12-20T05:10:00.000Z"),
      made("s4", "2026-12-20T05:20:00.000Z", "2026-12-20T05:21:00.000Z"),
    ];
    expect(continuationOf(sessions, { id: "s1" })?.id).toBe("s3");
    expect(continuationOf(sessions, { id: "s9" })).toBeUndefined();
  });
});
