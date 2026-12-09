import {
  Automation,
  AutomationRun,
  EventEnvelope,
  type GithubIssue,
  type Project,
  UpdateProjectRequest,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { AutomationService } from "../src/services/automations/automation-service";
import type { TriggerEvent } from "../src/services/automations/event-triggers";
import { INTAKE_RESERVATION } from "../src/services/automations/executor";
import { pendingGithubIntake, permitsGithubIntake } from "../src/services/automations/issue-intake";
import { issueVars } from "../src/services/automations/prompt";
import { ProjectService } from "../src/services/projects/project-service";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

const ts = "2026-12-01T10:00:00.000Z";
const automation = Automation.parse({
  id: "a1",
  name: "Triage",
  description: null,
  templateId: null,
  source: "database",
  enabled: true,
  target: { type: "project", projectId: "p-app" },
  trigger: { type: "event", event: "issue.opened" },
  action: { type: "triage" },
  createdAt: ts,
  updatedAt: ts,
});
const issue = (
  number: number,
  labels: string[],
  state: "open" | "closed" = "open",
): GithubIssue => ({
  projectId: "p-app",
  number,
  title: `Issue ${number}`,
  state,
  url: `https://github.com/acme/app/issues/${number}`,
  labels,
  author: "alice",
  body: null,
  comments: 0,
  createdAt: ts,
  updatedAt: ts,
  closedAt: state === "closed" ? ts : null,
  sessionIds: [],
});
const event = (i: GithubIssue): TriggerEvent => ({
  event: "issue.opened",
  projectId: i.projectId,
  vars: issueVars(i),
  issue: i,
  labels: i.labels,
  branch: null,
  author: i.author,
  sessionId: null,
});

describe("Assisted automation issue intake", () => {
  let env: FactoryEnv | undefined;
  afterEach(async () => {
    await env?.close();
    env = undefined;
  });

  it("persists the selected source and labels in the project projection", () => {
    env = createFactoryEnv();
    const projects = new ProjectService({
      db: env.db.db,
      store: env.store,
      projectsDir: env.dir,
      exec: async () => ({
        code: 0,
        stdout: "",
        stderr: "",
        notFound: false,
        timedOut: false,
        path: null,
      }),
    });
    const intake = { source: "jira", githubLabel: "go", jiraLabel: "agent" } as const;
    projects.update(env.project.id, UpdateProjectRequest.parse({ automationIntake: intake }));
    expect(projects.get(env.project.id).automationIntake).toEqual(intake);
  });

  it("gates issue starts, not notifications or factory intake", () => {
    env = createFactoryEnv();
    const p: Project = {
      ...env.project,
      automationIntake: { source: "jira", githubLabel: "go", jiraLabel: "agent" },
    };
    const e = event(issue(1, ["GO"]));
    expect(permitsGithubIntake(p, automation, e)).toBe(false);
    expect(
      permitsGithubIntake(
        p,
        { ...automation, action: { type: "start_session", prompt: "work" } },
        e,
      ),
    ).toBe(false);
    expect(
      permitsGithubIntake(
        p,
        { ...automation, action: { type: "message_pm", message: "notify" } },
        e,
      ),
    ).toBe(true);
    expect(permitsGithubIntake({ ...p, autonomyMode: "software_factory" }, automation, e)).toBe(
      true,
    );
    const both: Project = {
      ...p,
      automationIntake: { source: "both", githubLabel: "go", jiraLabel: "agent" },
    };
    expect(permitsGithubIntake(both, automation, e)).toBe(true);
    expect(permitsGithubIntake(both, automation, event(issue(2, [])))).toBe(false);
  });

  it("backfills only open matching issues and excludes recorded attempts, but retries skips", () => {
    env = createFactoryEnv();
    const p: Project = {
      ...env.project,
      automationIntake: { source: "github", githubLabel: "Go", jiraLabel: "agent" },
    };
    for (const i of [
      issue(1, ["go"]),
      issue(2, []),
      issue(3, ["GO"], "closed"),
      issue(4, ["GO"]),
      issue(5, ["go"]),
    ]) {
      env.store.append([
        { type: "issue.updated", sessionId: null, payload: { issue: i, changes: ["imported"] } },
      ]);
    }
    const saveRun = (n: number, status: "running" | "skipped") =>
      env?.store.append([
        {
          type: "automation_run.updated",
          sessionId: null,
          payload: {
            run: AutomationRun.parse({
              id: `run-${n}`,
              automationId: "a1",
              projectId: "p-app",
              issueNumber: n,
              status,
              triggeredBy: "event",
              startedBy: { kind: "automation", id: "a1" },
              purpose: "triage",
              workKey: `triage:${n}`,
              scope: { projectId: "p-app" },
              progress: null,
              skipReason: status === "skipped" ? "overlap" : null,
              sessionId: null,
              startedAt: ts,
              finishedAt: status === "skipped" ? ts : null,
              error: null,
            }),
          },
        },
      ]);
    saveRun(4, "running");
    saveRun(5, "skipped");
    expect(pendingGithubIntake(env.db.db, p, automation).map((i) => i.number)).toEqual([1, 5]);
    expect(
      pendingGithubIntake(
        env.db.db,
        { ...p, automationIntake: { source: "jira", githubLabel: "Go", jiraLabel: "agent" } },
        automation,
      ),
    ).toEqual([]);
    expect(
      pendingGithubIntake(env.db.db, p, {
        ...automation,
        trigger: { type: "event", event: "issue.commented" },
      }),
    ).toEqual([]);
    expect(
      pendingGithubIntake(env.db.db, p, {
        ...automation,
        trigger: { type: "event", event: "issue.labeled", filter: { labels: ["other"] } },
      }),
    ).toEqual([]);
    expect(
      pendingGithubIntake(env.db.db, { ...p, autonomyMode: "dark_factory" }, automation),
    ).toEqual([]);
  });

  it("actually starts a previously synced issue once and recovers interrupted claims", async () => {
    env = createFactoryEnv();
    const projects = new ProjectService({
      db: env.db.db,
      store: env.store,
      projectsDir: env.dir,
      exec: async () => ({
        code: 0,
        stdout: "",
        stderr: "",
        notFound: false,
        timedOut: false,
        path: null,
      }),
    });
    projects.update(env.project.id, {
      automationIntake: { source: "github", githubLabel: "go", jiraLabel: "codefactory" },
    });
    env.store.append([
      {
        type: "issue.updated",
        sessionId: null,
        payload: { issue: issue(11, ["go"]), changes: ["imported"] },
      },
    ]);
    let calls = 0;
    const service = new AutomationService({
      db: env.db.db,
      store: env.store,
      settings: env.settings,
      projects,
      sessions: env.sessions,
      repo: env.repo,
      inbox: env.inbox,
      github: env.gh,
      orchestration: () =>
        ({
          sendToRole: async () => {
            calls++;
            return { sessionId: "pm-1" };
          },
        }) as never,
      home: env.dir,
      rescanMs: 0,
    });
    service.definitions.create(
      {
        name: "Triage",
        projectId: env.project.id,
        enabled: true,
        trigger: { type: "event", event: "issue.opened" },
        action: { type: "triage" },
        workKey: "triage:{{issue.number}}",
      },
      { id: "a1" },
    );
    const completedStart = new Promise<void>((resolve) => {
      const unsubscribe = env?.store.subscribe((events) => {
        if (
          events.some((e) => {
            const parsed = EventEnvelope.safeParse(e);
            return (
              parsed.success &&
              parsed.data.type === "automation_run.updated" &&
              parsed.data.payload.run.sessionId === "pm-1"
            );
          })
        ) {
          unsubscribe?.();
          resolve();
        }
      });
    });
    service.start();
    try {
      await completedStart;
      expect(calls).toBe(1);
      expect(service.runs.list({ projectId: env.project.id })[0]).toMatchObject({
        issueNumber: 11,
        status: "running",
        sessionId: "pm-1",
      });
      service.refresh();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(calls).toBe(1);
      const claim = AutomationRun.parse({
        id: "interrupted",
        automationId: "a1",
        projectId: env.project.id,
        issueNumber: 12,
        status: "running",
        triggeredBy: "event",
        startedBy: { kind: "automation", id: "a1" },
        purpose: "triage",
        workKey: "triage:12",
        scope: { projectId: env.project.id },
        progress: { text: INTAKE_RESERVATION, at: ts },
        skipReason: null,
        sessionId: null,
        startedAt: ts,
        finishedAt: null,
        error: null,
      });
      service.runs.save(claim);
      service.runs.recoverIntakeClaims(ts);
      expect(service.runs.get("interrupted")).toMatchObject({ status: "failed" });
    } finally {
      service.stop();
    }
  });
});
