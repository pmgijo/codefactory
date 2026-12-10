import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentSkill } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { providerFiles } from "../src/services/agent-config/provider-files";
import { mergeReported } from "../src/services/agent-config/reported-loaded";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "cf-loaded-"));
  dirs.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

const skill = (name: string) => ({ name }) as unknown as AgentSkill;
const portable = (path: string) => path.replaceAll("\\", "/");

describe("What's loaded from the agent's report", () => {
  it("is files only when the agent reports nothing", () => {
    expect(mergeReported({ skills: [skill("a")], subagents: [], memory: [] }, null)).toEqual({
      basis: "files",
      plugins: [],
      reportedOnly: { skills: [], subagents: [] },
    });
  });

  it("lists what the agent reported that no file accounts for, plugin names matched bare", () => {
    const merged = mergeReported(
      { skills: [skill("deploy"), skill("review")], subagents: [{ name: "tester" }], memory: [{}] },
      {
        skills: ["deploy", "docs:review", "docs:publish"],
        subagents: ["tester", "general-purpose"],
        plugins: [{ name: "docs", path: "/p/docs" }],
      },
    );
    expect(merged).toEqual({
      basis: "reported_and_files",
      plugins: [{ name: "docs", path: "/p/docs" }],
      reportedOnly: { skills: ["docs:publish"], subagents: ["general-purpose"] },
    });
  });

  it("is reported alone when no file was found", () => {
    const merged = mergeReported(
      { skills: [], subagents: [], memory: [] },
      { skills: ["x"], subagents: [], plugins: [] },
    );
    expect(merged.basis).toBe("reported");
    expect(merged.reportedOnly.skills).toEqual(["x"]);
  });
});

describe("another provider's own files", () => {
  it("finds Copilot's instructions, rules, agents and skills, its .claude skills included", () => {
    const repo = tree({
      ".github/copilot-instructions.md": "Use pnpm.",
      ".github/instructions/api/backend.instructions.md": "x",
      ".github/agents/reviewer.md": "x",
      ".github/skills/release/SKILL.md": "---\nname: release\n---\n",
      ".claude/skills/deploy/SKILL.md": "---\nname: deploy\n---\n",
      "CLAUDE.md": "x",
      "AGENTS.md": "x",
      "src/index.ts": "x",
    });
    const home = tree({ ".copilot/agents/mine.md": "x" });
    const files = providerFiles("copilot", home, repo, repo);
    const by = (kind: string) =>
      files
        .filter((f) => f.kind === kind)
        .map((f) => `${f.scope}:${portable(f.displayPath)}:${f.name}`);
    expect(by("memory")).toEqual([
      "project:.github/copilot-instructions.md:copilot-instructions.md",
      "project:AGENTS.md:AGENTS.md",
      "project:CLAUDE.md:CLAUDE.md",
    ]);
    expect(by("rule")).toEqual([
      "project:.github/instructions/api/backend.instructions.md:backend.instructions.md",
    ]);
    expect(by("subagent")).toEqual([
      "project:.github/agents/reviewer.md:reviewer.md",
      "user:~/.copilot/agents/mine.md:mine.md",
    ]);
    expect(by("skill").map((s) => s.split(":").pop())).toEqual(["release", "deploy"]);
  });

  it("finds Cline's rules as a file or a folder, and nothing for providers it has no rules for", () => {
    const asFile = tree({ ".clinerules": "Be brief." });
    expect(providerFiles("cline", asFile, asFile, asFile).map((f) => f.displayPath)).toEqual([
      ".clinerules",
    ]);
    const asDir = tree({ ".clinerules/style.md": "x", ".clinerules/tests.md": "x" });
    expect(providerFiles("cline", asDir, asDir, asDir).map((f) => portable(f.displayPath))).toEqual(
      [".clinerules/style.md", ".clinerules/tests.md"],
    );
    expect(providerFiles("claude", asDir, asDir, asDir)).toEqual([]);
  });

  it("reads a nested working folder's AGENTS.md beside the repository's", () => {
    const repo = tree({ "AGENTS.md": "root", "packages/api/AGENTS.md": "api" });
    const cwd = join(repo, "packages/api");
    const names = providerFiles("copilot", repo, cwd, repo).map((f) => portable(f.displayPath));
    expect(names).toEqual(["../../AGENTS.md", "AGENTS.md"]);
  });
});
