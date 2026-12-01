import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FactoryLimits, type Project, type ProposedGate } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/client";
import { EventStore } from "../src/events/store";
import { runTool } from "../src/services/exec";
import { applyGates } from "../src/services/ground-truth/apply";
import { GroundTruthService } from "../src/services/ground-truth/ground-truth-service";
import { GroundTruthStore } from "../src/services/ground-truth/store";

/** Ground truth (§12.8): Apply into `.codefactory/project.json`, re-scans and what changed. */

const FIXTURES = join(import.meta.dirname, "fixtures", "ground-truth");
const NOW = new Date("2026-11-30T10:00:00.000Z");
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function gate(id: string, command: string, over: Partial<ProposedGate> = {}): ProposedGate {
  return { id, command, tool: id, reason: "", needsInstall: [], sources: [], stage: "pr", ...over };
}

describe("applyGates", () => {
  it("adds the chosen gates and keeps every other key", () => {
    const repo = tempDir("cf-gt-apply-");
    mkdirSync(join(repo, ".codefactory"));
    const file = join(repo, ".codefactory", "project.json");
    writeFileSync(
      file,
      JSON.stringify({ setup: ["pnpm install"], checks: ["pnpm test"], futureKey: { a: 1 } }),
    );
    const result = applyGates(repo, [
      gate("tests", "pnpm test", { name: "Tests", kind: "tests" }),
      gate("knip", "pnpm exec knip", { name: "Unused code", kind: "quality", ciCheck: "Check" }),
    ]);
    expect(result.added).toEqual([
      {
        command: "pnpm exec knip",
        name: "Unused code",
        kind: "quality",
        stage: "pr",
        ciCheck: "Check",
      },
    ]);
    expect(result.skipped).toEqual([
      { command: "pnpm test", reason: "Already one of the project's checks" },
    ]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      setup: ["pnpm install"],
      checks: [
        "pnpm test",
        {
          command: "pnpm exec knip",
          name: "Unused code",
          kind: "quality",
          stage: "pr",
          ciCheck: "Check",
        },
      ],
      futureKey: { a: 1 },
    });
  });

  it("creates the file, keeps the 20-check limit and refuses a broken file", () => {
    const repo = tempDir("cf-gt-apply-");
    const many = Array.from({ length: 21 }, (_, i) => gate(`g${i}`, `run ${i}`));
    const result = applyGates(repo, many);
    expect(result.added).toHaveLength(20);
    expect(result.skipped).toEqual([
      { command: "run 20", reason: "A project has at most 20 checks" },
    ]);
    const file = join(repo, ".codefactory", "project.json");
    expect(JSON.parse(readFileSync(file, "utf8")).checks).toHaveLength(20);

    writeFileSync(file, "{ not json");
    expect(() => applyGates(repo, [gate("x", "x")])).toThrow(/isn't valid JSON/);
    expect(readFileSync(file, "utf8")).toBe("{ not json");
  });
});

async function git(dir: string, ...args: string[]) {
  const r = await runTool("git", [
    "-C",
    dir,
    "-c",
    "user.email=t@example.com",
    "-c",
    "user.name=t",
    "-c",
    "commit.gpgsign=false",
    ...args,
  ]);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

async function createEnv() {
  const dir = tempDir("cf-gt-service-");
  const repo = join(dir, "repo");
  cpSync(join(FIXTURES, "pnpm-workspace"), repo, { recursive: true });
  await git(repo, "init", "-q", "-b", "main");
  await git(repo, "add", "-A");
  await git(repo, "commit", "-q", "-m", "init");
  const database = openDatabase(join(dir, "db.sqlite"));
  cleanups.unshift(() => database.close());
  const events = new EventStore(database.db);
  let project: Project = {
    id: "p1",
    kind: "local",
    name: "acme",
    slug: "acme",
    path: repo,
    isGitRepo: true,
    defaultBranch: "main",
    defaultProvider: null,
    defaultModel: null,
    defaultEffort: null,
    autonomy: null,
    autonomyMode: "assisted",
    visionPath: ".codefactory/VISION.md",
    factoryLimits: FactoryLimits.parse({}),
    killSwitch: false,
    timezone: "UTC",
    agentCiEnv: true,
    execution: { backend: "local" },
    pinned: false,
    sortOrder: 0,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    archivedAt: null,
  };
  const entered: string[] = [];
  const service = new GroundTruthService({
    store: new GroundTruthStore(database.db, events, () => NOW),
    projects: { get: () => project, list: () => [project] },
    events: {
      subscribe: (l) => events.subscribe(l),
      append: (e) => {
        const out = events.append(e);
        for (const ev of e) if (ev.type === "project.updated") project = ev.payload.project;
        return out;
      },
    },
    exec: runTool,
    draftSlugs: () => ["ground-truth/architecture", "billing/rules"],
    onEnteredFactory: (id) => entered.push(id),
    rescanEveryMs: 0,
    now: () => NOW,
  });
  cleanups.unshift(() => service.stop());
  return {
    repo,
    service,
    events,
    entered,
    project: () => project,
    setProject: (p: Project) => {
      project = p;
    },
  };
}

describe("GroundTruthService", () => {
  it("scans once on first view, then only when the default branch moved, and says what changed", async () => {
    const env = await createEnv();
    const first = await env.service.view("p1");
    expect(first.groundTruth.facts?.workspaces?.packages).toHaveLength(2);
    expect(first.groundTruth.proposal.gates.map((g) => g.id)).toContain("tests");
    expect(first.groundTruth.changes).toBeNull();
    expect(first.waitingDrafts).toEqual(["ground-truth/architecture"]);
    const seq = env.events.headSeq();

    // Nothing moved: no scan is saved.
    await env.service.checkAll();
    expect(env.events.headSeq()).toBe(seq);

    // A new commit on main that changes a manifest.
    const pkg = JSON.parse(readFileSync(join(env.repo, "package.json"), "utf8"));
    pkg.scripts.e2e = "playwright test";
    writeFileSync(join(env.repo, "package.json"), JSON.stringify(pkg));
    await git(env.repo, "commit", "-q", "-am", "e2e");
    await env.service.checkAll();
    const after = await env.service.view("p1");
    expect(after.groundTruth.changes?.changes).toEqual([
      { kind: "added", fact: "Script e2e (.)", before: null, after: "playwright test" },
    ]);
    expect(after.groundTruth.changes?.to).not.toBe(after.groundTruth.changes?.from);
  });

  it("applies gates and protected paths, and records both", async () => {
    const env = await createEnv();
    await env.service.view("p1");
    const result = env.service.applyGates("p1", ["tests", "audit"]);
    expect(result.added.map((c) => c.command)).toEqual(["pnpm run test", "pnpm audit --prod"]);
    expect(() => env.service.applyGates("p1", ["nope"])).toThrow(/No proposed gate/);
    const paths = env.service.applyProtectedPaths("p1", ["biome.json", ".github/workflows/**"]);
    expect(paths).toEqual(["biome.json", ".github/workflows/**"]);
    expect(env.project().factoryLimits.protectedPaths).toEqual(paths);
    const view = await env.service.view("p1");
    expect(view.currentChecks).toEqual(["pnpm run test", "pnpm audit --prod"]);
    expect(view.groundTruth.applied.gates?.commands).toEqual([
      "pnpm run test",
      "pnpm audit --prod",
    ]);
    expect(view.groundTruth.applied.protectedPaths?.globs).toEqual(paths);
  });

  it("scans when a project is switched into a factory mode, and only then", async () => {
    const env = await createEnv();
    env.service.start();
    const update = (mode: string) =>
      env.events.append([
        {
          type: "project.updated",
          sessionId: null,
          payload: { project: { ...env.project(), autonomyMode: mode } as Project },
        },
      ]);
    update("assisted");
    update("software_factory");
    await waitFor(() => env.entered.length === 1);
    // Factory to factory: no scan starts (it would be in flight at once).
    update("dark_factory");
    expect((env.service as unknown as { running: Map<string, unknown> }).running.size).toBe(0);
    expect(env.entered).toEqual(["p1"]);
    expect((await env.service.view("p1")).groundTruth.facts).not.toBeNull();
  });

  it("scans a missing folder as empty, without throwing", async () => {
    const env = await createEnv();
    env.setProject({ ...env.project(), path: join(env.repo, "missing") });
    const view = await env.service.view("p1");
    expect(view.groundTruth.facts?.ref).toEqual({ kind: "folder" });
    expect(view.groundTruth.facts?.languages).toEqual([]);
  });
});

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}
