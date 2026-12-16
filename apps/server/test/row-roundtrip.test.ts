import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InboxItem, Project } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Database, openDatabase } from "../src/db/client";
import { inboxToRow, projectToRow, rowToInbox, rowToProject } from "../src/db/rows";
import { inboxItems, projects } from "../src/db/schema";
import { removeTree } from "./support/remove-tree";

/**
 * An entity the log carries and a table stores comes back from the table equal to what went in.
 * The server reads from the tables, so a field a table drops is a setting the server never
 * sees (`Project.sessionReview` was one: written to the log, lost from `projects`).
 *
 * Each fixture sets every field of its contract to a value that is not its default, so a
 * dropped field fails the equality, and the first test fails when a field is added to the
 * contract and not to the fixture, so the guard can't fall behind.
 */

const TS = "2026-12-01T10:00:00.000Z";

const project: Project = {
  id: "p1",
  kind: "github",
  name: "App",
  slug: "app",
  path: "/work/app",
  isGitRepo: false,
  defaultBranch: "trunk",
  defaultProvider: "codex",
  defaultModel: "gpt-x",
  defaultEffort: "high",
  autonomy: "full",
  autonomyMode: "dark_factory",
  visionPath: "docs/VISION.md",
  factoryLimits: {
    maxConcurrentSessions: 4,
    maxMergesPerDay: 9,
    dailyBudget: { tokens: 1000, usd: 12.5 },
    itemBudget: { tokens: 500, usd: 2.5 },
    budgetScope: "project",
    pauseAfterConsecutiveFailures: 5,
    protectedPaths: ["infra/**"],
    allowDeploys: true,
    autoMerge: true,
    mergePolicy: "strict",
    trustedAuthors: ["octocat"],
  },
  killSwitch: true,
  timezone: "Europe/Madrid",
  agentCiEnv: false,
  worktreeFiles: ["apps/*/.env.local", ".env.local"],
  writableFolders: ["/Users/me/work/app"],
  // false, not true: an absent switch is the mode's default, and false must survive too.
  sessionReview: false,
  assistantAllPrs: true,
  tiers: {
    tiers: {
      strong: { provider: "claude", model: "opus" },
      mid: { provider: "claude", model: "sonnet" },
      small: { provider: "codex", model: null },
    },
    enabled: false,
  },
  execution: { backend: "docker" },
  jira: { site: "acme.atlassian.net", projectKey: "PAY", jql: "labels = codefactory" },
  automationIntake: { source: "both", githubLabel: "go", jiraLabel: "agent" },
  factoryIntake: { source: "sonar", minSeverity: "critical", batchSize: 4 },
  sonar: {
    keys: [{ path: "apps/offer-api", key: "acme_offer-api" }],
    checkName: "SonarQube",
    analysis: "pullRequest",
  },
  security: {
    snyk: { targets: [{ id: "3f9c0a52-6a7e-4d2b-9a43-0f8e6c1d2b7a", name: "acme/payments" }] },
    wiz: { repository: "acme/payments", projectId: "" },
  },
  pinned: true,
  sortOrder: 3,
  remoteWarning: {
    code: "github_remote_missing",
    remoteUrl: "https://example.com/x.git",
    detectedAt: TS,
  },
  github: {
    owner: "acme",
    repo: "app",
    remoteUrl: "https://github.com/acme/app.git",
    defaultBranch: "trunk",
  },
  createdAt: TS,
  updatedAt: "2026-12-01T11:00:00.000Z",
  archivedAt: "2026-12-01T12:00:00.000Z",
};

const inboxItem: InboxItem = {
  id: "i1",
  kind: "question",
  status: "resolved",
  priority: "high",
  notify: "failure",
  title: "Which database?",
  body: "Postgres or SQLite",
  projectId: "p1",
  sessionId: "s1",
  threadId: "t1",
  itemId: "it1",
  requestId: "r1",
  issue: { number: 7, url: "https://github.com/acme/app/issues/7", title: "Issue" },
  pr: { number: 8, url: "https://github.com/acme/app/pull/8", state: "open", title: "PR" },
  automationRunId: "run1",
  attempts: 3,
  redGates: { commands: ["pnpm test"], head: "abc123" },
  createdAt: TS,
  updatedAt: "2026-12-01T11:00:00.000Z",
  resolvedAt: "2026-12-01T12:00:00.000Z",
  resolution: { by: "codefactory", note: "answered" },
};

let dir: string;
const opened: Database[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codefactory-row-roundtrip-"));
});

afterEach(async () => {
  for (const db of opened.splice(0)) db.close();
  await removeTree(dir);
});

function open(): Database {
  const db = openDatabase(join(dir, "a.db"));
  opened.push(db);
  return db;
}

describe("the fixtures set every field of their contract", () => {
  it("a field added to a contract has to be added here, and so to its table", () => {
    const github = Project.options.find((o) => o.shape.kind.value === "github");
    expect(Object.keys(project).sort()).toEqual(Object.keys(github?.shape ?? {}).sort());
    expect(Object.keys(inboxItem).sort()).toEqual(Object.keys(InboxItem.shape).sort());
  });
});

describe("a project", () => {
  it("comes back equal from its row", () => {
    expect(rowToProject(projectToRow(project))).toEqual(project);
  });

  it("comes back equal from the table", () => {
    const { db } = open();
    db.insert(projects).values(projectToRow(project)).run();
    const [row] = db.select().from(projects).all();
    expect(row && rowToProject(row)).toEqual(project);
  });

  it("a local project, with the optional fields absent, comes back equal too", () => {
    const {
      github: _github,
      remoteWarning: _warning,
      sessionReview: _review,
      tiers: _tiers,
      jira: _jira,
      automationIntake: _automationIntake,
      factoryIntake: _factoryIntake,
      sonar: _sonar,
      security: _security,
      ...rest
    } = project;
    const local = Project.parse({ ...rest, kind: "local" });
    const { db } = open();
    db.insert(projects).values(projectToRow(local)).run();
    const [row] = db.select().from(projects).all();
    expect(row && rowToProject(row)).toEqual(local);
  });
});

describe("an inbox item", () => {
  it("comes back equal from its row", () => {
    expect(rowToInbox(inboxToRow(inboxItem))).toEqual(inboxItem);
  });

  it("comes back equal from the table", () => {
    const { db } = open();
    db.insert(inboxItems).values(inboxToRow(inboxItem)).run();
    const [row] = db.select().from(inboxItems).all();
    expect(row && rowToInbox(row)).toEqual(inboxItem);
  });
});
