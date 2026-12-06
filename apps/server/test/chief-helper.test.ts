import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isHelperSession,
  type ProviderInfo,
  type RawEventEnvelope,
  type Session,
  Settings,
  StartSessionRequest,
  type StartSessionRequestInit,
} from "@codefactory/contracts";
import { describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { codefactorySystemPrompt } from "../src/mcp/prompt";
import { deriveNotices } from "../src/services/orchestration/notices";
import { rolePrompt } from "../src/services/orchestration/prompts";
import { SessionRepo } from "../src/services/sessions/repo";
import { SessionService, type SessionServiceDeps } from "../src/services/sessions/session-service";
import { sampleSession } from "./helpers";
import { removeTree } from "./support/remove-tree";

/**
 * Chief is read-only, and a command it tried came back as "cancelled by the user". Work that needs
 * commands goes to the project's Assistant, or, for the computer itself, to a helper agent Chief
 * starts: no project, its own folder, Supervised at most, reporting to Chief.
 */

const ts = "2026-12-06T10:00:00.000Z";
const helper: Session = {
  ...sampleSession,
  id: "h1",
  projectId: null,
  role: "agent",
  rootThreadId: "t1",
  purpose: "Check free disk space",
  startedBy: { kind: "orchestrator", id: "chief" },
  result: { outcome: "success", summary: "C: has 12 GB free", at: ts },
};

describe("a helper session", () => {
  it("is an agent with no project that Chief started", () => {
    expect(isHelperSession(helper)).toBe(true);
    expect(isHelperSession({ ...helper, projectId: "p1" })).toBe(false);
    expect(isHelperSession({ ...helper, startedBy: { kind: "user" } })).toBe(false);
    expect(isHelperSession({ ...helper, role: "orchestrator" })).toBe(false);
  });

  it("gets a prompt of its own, not the project agent's", () => {
    const text = codefactorySystemPrompt(
      { ...helper, worktreePath: null, autonomy: "supervised" },
      null,
    );
    expect(text).toContain("You are a helper agent in CodeFactory");
    expect(text).toContain("Supervised");
    expect(text).toContain("`finish`");
    expect(text).not.toContain("create_pull_request");
    const projectAgent = codefactorySystemPrompt(
      { ...helper, projectId: "p1", worktreePath: "/wt/p/1", autonomy: "auto" },
      { kind: "github" },
    );
    expect(projectAgent).not.toContain("helper agent");
  });

  it("reports to Chief: finishes and failures wake it, questions ride along", () => {
    const sessions = new Map([[helper.id, helper]]);
    let seq = 0;
    const ev = (type: string, sessionId: string | null, payload: unknown): RawEventEnvelope => ({
      seq: ++seq,
      sessionId,
      type,
      payload,
      ts,
    });
    const out = deriveNotices(
      [
        ev("agent.turn.completed", "h1", { type: "turn.completed", threadId: "t1", turnId: "u1" }),
        ev("inbox.created", null, {
          item: { id: "a1", kind: "approval", title: "Run Get-PSDrive?", sessionId: "h1" },
        }),
        ev("inbox.created", null, {
          item: {
            id: "f1",
            kind: "run_failed",
            title: "Run failed",
            body: "boom",
            sessionId: "h1",
          },
        }),
      ],
      { session: (id) => sessions.get(id), finalMessage: () => "Done" },
    );
    expect(out.map((d) => [d.notice.id, d.notice.target, d.wake])).toEqual([
      ["session.finished:h1:u1", "orchestrator", true],
      ["session.needs_input:a1", "orchestrator", false],
      ["session.failed:f1", "orchestrator", true],
    ]);
    const finished = out[0]?.notice;
    expect(finished?.type === "session.finished" && finished.data.summary).toBe(
      "C: has 12 GB free",
    );
  });
});

describe("Chief's prompt", () => {
  it("passes refused or command work on instead of reporting it cancelled", () => {
    const text = rolePrompt("orchestrator");
    expect(text).toContain("`start_helper`");
    expect(text).toMatch(/refused command .* is never your answer to the user/);
    expect(text).toMatch(/For disk space, call `clean_up_worktrees` first/);
  });
});

describe("SessionService.start for a helper", () => {
  const info: ProviderInfo = {
    id: "fake",
    displayName: "fake",
    models: [],
    capabilities: {
      resume: true,
      steer: true,
      interrupt: true,
      approvals: true,
      userQuestions: true,
      subagents: false,
      rollback: false,
      fork: false,
      images: false,
      planMode: false,
      reasoningEffort: false,
      mcp: true,
      skills: false,
      readOnly: true,
    },
  };

  it("starts without a project at Supervised at most; other agents still need one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "codefactory-helper-start-"));
    const database = openDatabase(join(dir, "codefactory.db"));
    try {
      const repo = new SessionRepo(database.db, new EventStore(database.db));
      const sessions = new SessionService({
        repo,
        projects: { get: () => undefined },
        runner: { providers: () => [info], isConnected: () => true },
        settings: { get: () => Settings.parse({}) },
        launcher: { launch: vi.fn(async () => {}) },
      } as unknown as SessionServiceDeps);
      const start = (over: Partial<StartSessionRequestInit>) =>
        sessions.start(
          StartSessionRequest.parse({
            projectId: null,
            provider: "fake",
            purpose: `Helper ${Math.random()}`,
            startedBy: { kind: "orchestrator" },
            ...over,
          }),
        );
      for (const asked of ["full", "auto", "supervised"] as const) {
        const started = await start({ autonomy: asked });
        if (started.status !== "started") throw new Error(started.status);
        expect(repo.get(started.sessionId).autonomy, asked).toBe("supervised");
      }
      const readOnly = await start({ autonomy: "read_only" });
      if (readOnly.status !== "started") throw new Error(readOnly.status);
      expect(repo.get(readOnly.sessionId).autonomy).toBe("read_only");
      await expect(start({ startedBy: { kind: "user" } })).rejects.toMatchObject({
        code: "project_required",
      });
      await expect(start({ startedBy: { kind: "pm" } })).rejects.toMatchObject({
        code: "project_required",
      });
    } finally {
      database.close();
      await removeTree(dir);
    }
  });
});
