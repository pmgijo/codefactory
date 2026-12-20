import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Session } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { handoffSourceFolder, localOutgoingFile } from "../src/services/outgoing-paths";
import { failoverContinuation } from "../src/services/sessions/failover-continuation";
import { sampleSession } from "./helpers";

// After failover handed a Claude session off to Copilot, the person asked the stopped Claude
// session again and got the same Portkey 412: the message reopened Claude. Messages now go to the
// session that continues the work, and that session can share the files the earlier one made.

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 20, 5, minutes)).toISOString();
const stopped = { ...sampleSession, id: "s1", status: "stopped", provider: "claude" } as Session;
const handoff = (id: string, minutes: number, patch: Partial<Session> = {}): Session =>
  ({
    ...sampleSession,
    id,
    provider: "copilot",
    createdAt: at(minutes),
    forkedFrom: { sessionId: "s1", checkpoint: null, kind: "handoff" },
    ...patch,
  }) as Session;
const repoOf = (sessions: Session[]) => ({ list: () => sessions });

describe("the session that continues a stopped one's work", () => {
  it("is the newest hand-off from it that isn't archived", () => {
    const repo = repoOf([
      handoff("s2", 1),
      handoff("s3", 5),
      handoff("s4", 9, { archivedAt: at(10) }),
      {
        ...handoff("s5", 9),
        forkedFrom: { sessionId: "s1", checkpoint: 2, kind: "fork" },
      } as Session,
    ]);
    expect(failoverContinuation(repo, stopped)?.id).toBe("s3");
  });

  it("is none while the session isn't stopped, or for a provider that is down", () => {
    const repo = repoOf([handoff("s2", 1)]);
    expect(failoverContinuation(repo, { ...stopped, status: "idle" })).toBeUndefined();
    expect(failoverContinuation(repo, stopped, (p) => p === "copilot")).toBeUndefined();
  });
});

describe("sharing a file from the session a hand-off continues", () => {
  it("is allowed from that session's worktree, and from no other folder", () => {
    // Outside the temp folder, which every session may share from anyway.
    const root = mkdtempSync(join(process.cwd(), ".cf-handoff-share-"));
    const old = join(root, "old");
    const mine = join(root, "mine");
    const other = join(root, "other");
    for (const d of [old, mine, other]) mkdirSync(d);
    writeFileSync(join(old, "mock.html"), "<html></html>");
    writeFileSync(join(other, "secret.txt"), "x");
    const services = {
      sessionRepo: {
        find: (id: string) =>
          id === "s1" ? { session: { ...stopped, worktreePath: old } as Session } : undefined,
      } as never,
    };
    const alsoFrom = handoffSourceFolder(services, handoff("s2", 1));
    expect(alsoFrom).toEqual([old]);
    const opts = { cwd: mine, artifactsDir: join(root, "art"), use: "shared" as const, alsoFrom };
    expect(localOutgoingFile(join(old, "mock.html"), opts)).toMatch(/mock\.html$/);
    expect(() => localOutgoingFile(join(other, "secret.txt"), opts)).toThrow(/working directory/);
    expect(handoffSourceFolder(services, { forkedFrom: null })).toEqual([]);
    rmSync(root, { recursive: true, force: true });
  });
});
