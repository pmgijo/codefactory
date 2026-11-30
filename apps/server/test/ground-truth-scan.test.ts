import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proposeGates } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { runTool } from "../src/services/exec";
import { scanProject } from "../src/services/ground-truth/scan";

/**
 * The ground-truth scan (§12.8) on fixture folders: a pnpm workspace, a single package and a
 * polyglot monorepo with nested lockfiles. Each is scanned as a plain folder and as a git
 * repository made here, and must give the same facts both ways.
 */

const FIXTURES = join(import.meta.dirname, "fixtures", "ground-truth");
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function copy(fixture: string): string {
  const dir = mkdtempSync(join(tmpdir(), `cf-gt-${fixture}-`));
  dirs.push(dir);
  cpSync(join(FIXTURES, fixture), dir, { recursive: true });
  // Dependencies are never read, even when they are committed.
  mkdirSync(join(dir, "node_modules", "left-pad"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "left-pad", "package.json"), '{"name":"left-pad"}');
  return dir;
}

async function git(dir: string, ...args: string[]) {
  const r = await runTool(
    "git",
    [
      "-C",
      dir,
      "-c",
      "user.email=t@example.com",
      "-c",
      "user.name=t",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { timeoutMs: 30_000 },
  );
  if (r.code !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

async function asRepo(fixture: string): Promise<string> {
  const dir = copy(fixture);
  await git(dir, "init", "-q", "-b", "main");
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "init");
  return dir;
}

const scan = (path: string, defaultBranch: string | null = "main") =>
  scanProject({ exec: runTool, path, defaultBranch });

describe("ground truth scan: a pnpm workspace", () => {
  it("finds the workspace, scripts, tools, CI and tests", async () => {
    const { facts } = await scan(copy("pnpm-workspace"));
    expect(facts.ref).toEqual({ kind: "folder" });
    expect(facts.languages.map((l) => l.name)).toEqual(["typescript"]);
    expect(facts.typescript).toEqual({
      declared: "^5.8.0",
      resolved: "5.8.3",
      source: { path: "package.json" },
    });
    expect(facts.packageManagers).toEqual([
      { name: "pnpm", version: "10.12.1", source: { path: "pnpm-lock.yaml" } },
    ]);
    expect(facts.workspaces).toEqual({
      tool: "pnpm",
      patterns: ["apps/*", "packages/*", "!packages/legacy"],
      packages: [
        { path: "apps/web", name: "@acme/web" },
        { path: "packages/ui", name: "@acme/ui" },
      ],
      source: { path: "pnpm-workspace.yaml" },
    });
    expect(facts.scripts.map((s) => `${s.package}:${s.name}`)).toEqual([
      ".:lint",
      ".:test",
      ".:typecheck",
      "apps/web:dev",
      "packages/ui:build",
    ]);
    expect(facts.tools.map((t) => `${t.tool}/${t.role}@${t.config ?? t.source.path}`)).toEqual([
      "@biomejs/biome/lint@biome.json",
      "knip/unused@packages/ui/package.json",
      "typescript/types@tsconfig.json",
      "vitest/tests@vitest.config.ts",
    ]);
    expect(facts.ci).toEqual([
      {
        workflow: ".github/workflows/ci.yml",
        name: "CI",
        jobs: [
          {
            id: "check",
            name: "Check",
            runs: ["pnpm install --frozen-lockfile", "pnpm typecheck", "pnpm test"],
          },
        ],
      },
    ]);
    expect(facts.testLocations.map((t) => t.pattern)).toEqual([
      "packages/ui/test/",
      "**/*.test.ts",
    ]);
    expect(facts.toolConfigs).toEqual([
      "**/tsconfig.json",
      "biome.json",
      "tsconfig.json",
      "vitest.config.ts",
    ]);
    expect(facts.limits).toEqual([]);

    const proposal = proposeGates(facts);
    expect(proposal.gates.map((g) => `${g.id}:${g.command}:${g.ciCheck ?? "-"}`)).toEqual([
      "lint:pnpm run lint:-",
      "types:pnpm run typecheck:Check",
      "tests:pnpm run test:Check",
      "eslint:pnpm exec eslint .:-",
      "jscpd:pnpm exec jscpd --exitCode 1 --gitignore .:-",
      "knip:pnpm exec knip:-",
      "audit:pnpm audit --prod:-",
    ]);
    expect(proposal.gates.find((g) => g.id === "knip")?.needsInstall).toEqual([]);
  });

  it("gives the same facts from the default branch's commit, whatever is checked out", async () => {
    const dir = await asRepo("pnpm-workspace");
    const folder = await scan(copy("pnpm-workspace"));
    const first = await scan(dir);
    const sha = await git(dir, "rev-parse", "HEAD");
    expect(first.facts.ref).toEqual({ kind: "commit", branch: "main", sha });
    expect({ ...first.facts, ref: null }).toEqual({ ...folder.facts, ref: null });

    // Another branch checked out, with a changed manifest and a dirty file: main's facts stand.
    await git(dir, "checkout", "-q", "-b", "feature");
    writeFileSync(join(dir, "package.json"), '{"name":"changed","scripts":{"x":"y"}}');
    await git(dir, "commit", "-q", "-am", "change");
    writeFileSync(join(dir, "tsconfig.json"), "{ dirty");
    const again = await scan(dir);
    expect(again).toEqual(first);

    // A change on main changes the fingerprint and the facts.
    await git(dir, "checkout", "-q", "-f", "main");
    writeFileSync(join(dir, "packages", "ui", "package.json"), '{"name":"@acme/ui2"}');
    await git(dir, "commit", "-q", "-am", "rename");
    const changed = await scan(dir);
    expect(changed.fingerprint).not.toBe(first.fingerprint);
    expect(changed.facts.workspaces?.packages[1]).toEqual({
      path: "packages/ui",
      name: "@acme/ui2",
    });
  });
});

describe("ground truth scan: a single package", () => {
  it("reads npm's lockfile and leaves ESLint out on TypeScript 6.2", async () => {
    const dir = await asRepo("single-package");
    const { facts } = await scan(dir);
    expect(facts.workspaces).toBeNull();
    expect(facts.typescript).toEqual({
      declared: "~6.2.0",
      resolved: "6.2.1",
      source: { path: "package.json" },
    });
    expect(facts.packageManagers.map((p) => p.name)).toEqual(["npm"]);
    expect(facts.tools.map((t) => `${t.tool}@${t.config ?? "-"}`)).toEqual([
      "eslint@eslint.config.mjs",
      "jest@jest.config.js",
      "typescript@tsconfig.json",
    ]);
    expect(facts.testLocations.map((t) => t.pattern)).toEqual([
      "src/__tests__/",
      "**/__tests__/**/*.ts",
    ]);
    const proposal = proposeGates(facts);
    expect(proposal.gates.map((g) => g.id)).toEqual([
      "lint-pr",
      "lint",
      "types",
      "tests",
      "jscpd",
      "knip",
      "audit",
    ]);
    expect(proposal.gates.find((g) => g.id === "types")?.command).toBe(
      "npx --no-install tsc --noEmit",
    );
    expect(proposal.omitted.find((o) => o.id === "eslint")?.reason).toContain("6.2.1");
  });
});

describe("ground truth scan: a polyglot monorepo", () => {
  it("finds every language and nested lockfile, and says what it didn't read", async () => {
    const dir = await asRepo("polyglot");
    const { facts } = await scan(dir);
    expect(facts.languages.map((l) => `${l.name}@${l.source.path}`)).toEqual([
      "go@services/api/go.mod",
      "python@services/ml/pyproject.toml",
      "rust@tools/cli/Cargo.toml",
      "typescript@web/tsconfig.json",
    ]);
    expect(facts.packageManagers.map((p) => `${p.name}@${p.source.path}`)).toEqual([
      "go@services/api/go.mod",
      "poetry@services/ml/poetry.lock",
      "cargo@tools/cli/Cargo.lock",
      "yarn@web/yarn.lock",
    ]);
    expect(facts.typescript).toEqual({
      declared: null,
      resolved: null,
      source: { path: "web/tsconfig.json" },
    });
    expect(facts.tools.map((t) => `${t.tool}/${t.role}`)).toEqual([
      "pytest/tests",
      "ruff/lint",
      "typescript/types",
    ]);
    expect(facts.testLocations.map((t) => t.pattern)).toEqual(["services/ml/tests/", "tests"]);
    expect(facts.ci[0]?.jobs.map((j) => `${j.name ?? j.id}: ${j.runs.join(", ")}`)).toEqual([
      "go: go test ./...",
      "Python tests: pytest",
    ]);
    expect(facts.limits).toEqual(["Manifests more than 5 folders deep aren't read"]);
    const proposal = proposeGates(facts);
    expect(proposal.gates).toEqual([]);
    expect(proposal.omitted[0]?.reason).toContain("only in subfolders");
    expect(proposal.protectedPaths.map((p) => p.glob)).toEqual([
      "**/tsconfig.json",
      ".github/workflows/**",
    ]);
  });

  it("is the same as a folder", async () => {
    const repo = await scan(await asRepo("polyglot"));
    const folder = await scan(copy("polyglot"), null);
    expect({ ...folder.facts, ref: null }).toEqual({ ...repo.facts, ref: null });
  });
});
