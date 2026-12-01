import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { LoadedProviderFile } from "@codefactory/contracts";
import { frontMatter } from "./paths";

/**
 * The instruction, rule, skill and agent files of providers whose native config CodeFactory
 * lists but doesn't edit (§12.4), at the locations each one documents. Only files that exist.
 */

type Kind = LoadedProviderFile["kind"];

/** One place a provider reads: a file, every `*.ext` in a folder, or `<dir>/<name>/SKILL.md`. */
type Spot =
  | { kind: Kind; file: string }
  | { kind: Kind; dir: string; ext: string; deep?: boolean }
  | { kind: "skill"; skillsDir: string };

/** Project spots, relative to the repository root (and the working folder, for `AGENTS.md`). */
const PROJECT: Record<string, Spot[]> = {
  copilot: [
    { kind: "memory", file: ".github/copilot-instructions.md" },
    { kind: "rule", dir: ".github/instructions", ext: ".instructions.md", deep: true },
    { kind: "memory", file: "AGENTS.md" },
    // Copilot also reads a repository's CLAUDE.md and GEMINI.md, and Claude-format skills.
    { kind: "memory", file: "CLAUDE.md" },
    { kind: "memory", file: "GEMINI.md" },
    { kind: "subagent", dir: ".github/agents", ext: ".md" },
    { kind: "skill", skillsDir: ".github/skills" },
    { kind: "skill", skillsDir: ".claude/skills" },
  ],
  cline: [
    { kind: "rule", file: ".clinerules" },
    { kind: "rule", dir: ".clinerules", ext: ".md", deep: true },
    { kind: "memory", file: "AGENTS.md" },
  ],
};

/** User spots, relative to the home folder. */
const USER: Record<string, Spot[]> = {
  copilot: [
    { kind: "subagent", dir: ".copilot/agents", ext: ".md" },
    { kind: "skill", skillsDir: ".copilot/skills" },
  ],
};

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

function filesIn(dir: string, ext: string, deep: boolean, depth = 0): string[] {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => {
      const p = join(dir, e.name);
      if (e.isDirectory() && deep && depth < 4 && !e.name.startsWith(".")) {
        return filesIn(p, ext, deep, depth + 1);
      }
      return e.isFile() && e.name.endsWith(ext) ? [p] : [];
    });
}

function found(spot: Spot, base: string): { path: string; name: string }[] {
  if ("file" in spot) {
    const p = join(base, spot.file);
    return isFile(p) ? [{ path: p, name: basename(p) }] : [];
  }
  if ("skillsDir" in spot) {
    return filesIn(join(base, spot.skillsDir), ".md", true).flatMap((p) => {
      if (basename(p) !== "SKILL.md") return [];
      const name = frontMatter(p).name ?? basename(join(p, ".."));
      return [{ path: p, name }];
    });
  }
  return filesIn(join(base, spot.dir), spot.ext, spot.deep ?? false).map((p) => ({
    path: p,
    name: basename(p),
  }));
}

/** The files `provider` reads for a session in `cwd`, project ones first, then the user's. */
export function providerFiles(
  provider: string,
  home: string,
  cwd: string,
  gitRoot: string | null,
): LoadedProviderFile[] {
  const root = gitRoot ?? cwd;
  const out: LoadedProviderFile[] = [];
  const seen = new Set<string>();
  const add = (path: string, name: string, kind: Kind, scope: "user" | "project") => {
    if (seen.has(path) || !existsSync(path)) return;
    seen.add(path);
    const displayPath =
      scope === "user" ? `~/${relative(home, path)}` : relative(cwd, path) || name;
    out.push({ kind, scope, name, displayPath, absolutePath: path });
  };
  // The repository root, and the working folder when it is deeper (nested AGENTS.md and the like).
  const bases = root === cwd ? [root] : [root, cwd];
  for (const spot of PROJECT[provider] ?? []) {
    for (const base of bases)
      for (const f of found(spot, base)) add(f.path, f.name, spot.kind, "project");
  }
  for (const spot of USER[provider] ?? []) {
    for (const f of found(spot, home)) add(f.path, f.name, spot.kind, "user");
  }
  return out;
}
