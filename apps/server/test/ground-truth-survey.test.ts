import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  InboxItem,
  Project,
  ProviderInfo,
  RawEventEnvelope,
  Session,
  StartSessionRequest,
  SurveyDraftSubmission,
} from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventStore } from "../src/events/store";
import { ContextDrafts } from "../src/services/context/drafts";
import { ServiceError } from "../src/services/errors";
import { GroundTruthService } from "../src/services/ground-truth/ground-truth-service";
import { GroundTruthStore } from "../src/services/ground-truth/store";
import { GroundTruthSurveys, surveyWorkKey } from "../src/services/ground-truth/survey";
import { type ContextEnv, createContextEnv } from "./support/context-env";

/**
 * The ground-truth survey (§12.8): one Read-only session whose documents become drafts, a
 * reminder when a turn ends unfinished, and the one inbox item while drafts wait.
 */

const NOW = new Date("2026-11-30T10:00:00.000Z");

let env: ContextEnv;
beforeEach(() => {
  env = createContextEnv();
  writeFileSync(
    join(env.repo, "package.json"),
    JSON.stringify({
      name: "acme",
      scripts: { test: "vitest run" },
      devDependencies: { typescript: "^5.8.0" },
    }),
  );
});
afterEach(() => env.close());

const PROVIDERS = [
  { id: "claude", displayName: "Claude Code", capabilities: { mcp: true } },
  { id: "plain", displayName: "Plain", capabilities: { mcp: false } },
] as unknown as ProviderInfo[];

function setup(opts: { readOnly?: boolean; providers?: ProviderInfo[] } = {}) {
  const events = new EventStore(env.db.db);
  const store = new GroundTruthStore(env.db.db, events, () => NOW);
  const project = {
    id: "p1",
    name: "Acme",
    path: env.repo,
    defaultBranch: null,
  } as unknown as Project;
  const projects = { get: () => project, list: () => [project] };
  const drafts = new ContextDrafts({ projects, library: env.context });
  const sessions = new Map<string, Session>();
  const turns = new Map<string, number>();
  const started: StartSessionRequest[] = [];
  const sent: string[] = [];
  const inbox = new Map<string, InboxItem>();
  const listeners: Array<(events: RawEventEnvelope[]) => void> = [];
  const gt = new GroundTruthService({
    store,
    projects,
    events,
    exec: async () => ({
      code: 1,
      stdout: "",
      stderr: "not a repo",
      notFound: false,
      timedOut: false,
      path: null,
    }),
    draftSlugs: (id) => drafts.list(id).drafts.map((d) => d.slug),
    rescanEveryMs: 0,
    now: () => NOW,
  });
  const surveys = new GroundTruthSurveys({
    store,
    groundTruth: gt,
    projects,
    repo: {
      find: (id: string) => (sessions.has(id) ? { session: sessions.get(id) } : undefined),
      rootTurnIds: (s: Session) => Array.from({ length: turns.get(s.id) ?? 0 }, (_, i) => `t${i}`),
      turn: () => undefined,
      list: () => [],
      turnCount: () => 0,
    } as never,
    sessions: {
      async start(req) {
        if (req.autonomy === "read_only" && opts.readOnly === false) {
          throw new ServiceError(400, "read_only_unsupported", "no read-only");
        }
        started.push(req);
        const id = `s${started.length}`;
        sessions.set(id, {
          id,
          role: "agent",
          projectId: "p1",
          workKey: req.workKey,
          status: "running",
          archivedAt: null,
        } as unknown as Session);
        return { status: "started", sessionId: id } as never;
      },
      async send(_id, req) {
        sent.push(req.input.text);
      },
      async stop() {},
    },
    drafts,
    inbox: { find: (id) => inbox.get(id), put: (item) => (inbox.set(item.id, item), item) },
    subscribe: (l) => {
      listeners.push(l);
      return () => undefined;
    },
    providers: () => opts.providers ?? PROVIDERS,
    configuredProvider: () => null,
    providerReady: async () => ({ runnable: true, message: null }),
    now: () => NOW,
  });
  surveys.start();
  /** The session ends a root turn and goes idle. */
  const endTurn = (id: string) => {
    turns.set(id, (turns.get(id) ?? 0) + 1);
    const session = { ...sessions.get(id), status: "idle" } as Session;
    sessions.set(id, session);
    for (const l of listeners)
      l([{ type: "session.updated", sessionId: id, payload: { session } } as never]);
  };
  return { store, surveys, started, sent, inbox, drafts, endTurn };
}

const doc = (kind: SurveyDraftSubmission["kind"], body = "Body"): SurveyDraftSubmission => ({
  kind,
  title: `The ${kind}`,
  summary: `What the ${kind} says.`,
  keywords: ["acme"],
  sources: ["package.json", "src/index.ts"],
  body: `${body}\n\napi_key = sk-live-1234567890abcdefghijklmnop`,
});

describe("GroundTruthSurveys", () => {
  it("starts one Read-only session in the project folder with the scan's facts", async () => {
    const t = setup();
    const gt = await t.surveys.begin("p1", "button");
    const survey = gt.survey;
    expect(survey).toMatchObject({
      status: "running",
      provider: "claude",
      sessionId: "s1",
      trigger: "button",
    });
    const req = t.started[0];
    expect(req).toMatchObject({ autonomy: "read_only", workspace: { mode: "repo_root" } });
    expect(req?.workKey).toBe(surveyWorkKey("p1", survey?.id ?? ""));
    expect(req?.input?.text).toContain("Script test (.): vitest run");
    await expect(t.surveys.begin("p1", "button")).rejects.toThrow(/already running/);
  });

  it("falls back to Supervised where read-only isn't enforced", async () => {
    const t = setup({ readOnly: false });
    await t.surveys.begin("p1", "button");
    expect(t.started[0]?.autonomy).toBe("supervised");
  });

  it("writes each document as a masked draft with its sources and a review interval", async () => {
    const t = setup();
    await t.surveys.begin("p1", "button");
    expect(t.surveys.submitDraft("s1", doc("architecture"))).toContain(
      "Still to hand in: conventions",
    );
    t.surveys.submitDraft("s1", doc("architecture", "Second"));
    const draft = t.drafts.get("p1", "ground-truth/architecture");
    expect(draft.draft.meta).toMatchObject({ reviewEveryDays: 90, tags: ["ground-truth"] });
    expect(draft.contents).toContain("Second");
    expect(draft.contents).toContain("## Sources\n\n- `package.json`\n- `src/index.ts`");
    expect(draft.contents).not.toContain("sk-live-1234567890");
    // Not in the library: no agent reads it until a person approves it.
    expect(existsSync(join(env.repo, ".codefactory", "context", "ground-truth"))).toBe(false);
    expect(t.store.get("p1").survey?.drafts).toEqual([
      { kind: "architecture", slug: "ground-truth/architecture" },
    ]);
    // Another session can't hand anything in.
    expect(() => t.surveys.submitDraft("s9", doc("unknowns"))).toThrow(/No survey/);
  });

  it("finishes, raises one inbox item while drafts wait, and closes it once none does", async () => {
    const t = setup();
    await t.surveys.begin("p1", "button");
    expect(t.surveys.finish("s1")).toMatch(/Nothing was handed in/);
    t.surveys.submitDraft("s1", doc("unknowns"));
    t.surveys.finish("s1");
    expect(t.store.get("p1").survey?.status).toBe("done");
    const item = t.inbox.get("inbox:ground-truth:p1");
    expect(item).toMatchObject({ status: "open", title: "Review the project's ground truth" });
    expect(item?.body).toContain("1 draft from the survey");
    t.drafts.reject("p1", "ground-truth/unknowns");
    t.surveys.refreshInbox("p1");
    expect(t.inbox.get("inbox:ground-truth:p1")?.status).toBe("resolved");
    // Finished: its tools are no longer listed to it.
    expect(t.surveys.held("s1")).toBeNull();
  });

  it("reminds a surveyor twice, then ends the survey", async () => {
    const t = setup();
    await t.surveys.begin("p1", "button");
    t.endTurn("s1");
    expect(t.sent).toEqual([
      expect.stringContaining("still missing architecture, conventions, how_to_run, unknowns"),
    ]);
    t.surveys.submitDraft("s1", doc("conventions"));
    t.endTurn("s1");
    expect(t.sent).toHaveLength(2);
    t.endTurn("s1");
    expect(t.sent).toHaveLength(2);
    expect(t.store.get("p1").survey).toMatchObject({ status: "done", reminders: 2 });
  });

  it("surveys on the first switch to a factory mode only, and records why it couldn't", async () => {
    const t = setup({ providers: [PROVIDERS[1] as ProviderInfo] });
    await t.surveys.firstTime("p1");
    expect(t.store.get("p1").survey).toMatchObject({ status: "failed", sessionId: null });
    expect(t.store.get("p1").survey?.error).toMatch(/No provider can run the survey/);
    await t.surveys.firstTime("p1");
    expect(t.started).toEqual([]);
  });
});
