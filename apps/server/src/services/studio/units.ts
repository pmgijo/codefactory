import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { legacyModules } from "./legacy-files";
import { readText, SKIP_DIRS, walk } from "./material";

/**
 * The units a repository is read in, one agent each: a monorepo's workspace packages or apps
 * (npm, yarn or pnpm workspaces, lerna, Maven or Gradle modules, a .NET solution's projects, a Go
 * workspace), else its top source folders (the children of apps/, packages/, src/ and the like),
 * else, for one large codebase, its biggest folder's children. A small repository is one unit.
 */

export interface RepoUnits {
  /** Unit folders relative to the repository, `.` for the whole of it. */
  units: string[];
  /** How they were found, for the person: "pnpm workspace", "top folders"... */
  how: string;
}

const UNITS_MAX = 120;
const SMALL_REPO_FILES = 400;
const CHUNK_FILES = 2_500;

const dirs = (abs: string): string[] => {
  try {
    return readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
};

/** Expand workspace globs one level: `apps/*` lists apps/'s folders, `libs/core` stays. */
function expand(root: string, patterns: string[]): string[] {
  const out = new Set<string>();
  for (const raw of patterns) {
    const p = raw.trim().replace(/^\.\//, "").replace(/\/$/, "");
    if (!p || p.startsWith("!")) continue;
    const star = p.indexOf("*");
    if (star < 0) {
      if (existsSync(join(root, p))) out.add(p);
      continue;
    }
    const parent = p.slice(0, star).replace(/\/$/, "");
    for (const d of dirs(join(root, parent))) out.add(parent ? `${parent}/${d}` : d);
  }
  return [...out].filter((u) => isDir(join(root, u))).sort();
}

const isDir = (abs: string) => {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
};

const read = (root: string, name: string) =>
  existsSync(join(root, name)) ? readText(join(root, name), 200_000) : "";

/** Workspace members from the repository's own configuration, with what named them. */
function workspace(root: string): RepoUnits | null {
  const pkg = read(root, "package.json");
  if (pkg) {
    try {
      const w = (JSON.parse(pkg) as { workspaces?: string[] | { packages?: string[] } }).workspaces;
      const list = Array.isArray(w) ? w : (w?.packages ?? []);
      const units = expand(root, list);
      if (units.length > 1) return { units, how: "npm or yarn workspaces" };
    } catch {
      // not JSON
    }
  }
  const pnpm = read(root, "pnpm-workspace.yaml");
  if (pnpm) {
    const list = [...pnpm.matchAll(/^\s*-\s*['"]?([^'"\n#]+)['"]?/gm)].map((m) => m[1] ?? "");
    const units = expand(root, list);
    if (units.length > 1) return { units, how: "pnpm workspace" };
  }
  const lerna = read(root, "lerna.json");
  if (lerna) {
    try {
      const units = expand(root, (JSON.parse(lerna) as { packages?: string[] }).packages ?? []);
      if (units.length > 1) return { units, how: "lerna" };
    } catch {
      // not JSON
    }
  }
  const pom = read(root, "pom.xml");
  if (pom) {
    const units = expand(
      root,
      [...pom.matchAll(/<module>([^<]+)<\/module>/g)].map((m) => m[1] ?? ""),
    );
    if (units.length > 1) return { units, how: "Maven modules" };
  }
  const gradle = read(root, "settings.gradle") || read(root, "settings.gradle.kts");
  if (gradle) {
    const names = [...gradle.matchAll(/['"]:?([\w\-./:]+)['"]/g)]
      .map((m) => (m[1] ?? "").replace(/:/g, "/"))
      .filter((n) => n && !n.includes("."));
    const units = expand(root, names);
    if (units.length > 1) return { units, how: "Gradle modules" };
  }
  const sln = readdirSync(root).find((f) => f.endsWith(".sln"));
  if (sln) {
    const text = read(root, sln);
    const units = [
      ...new Set(
        [...text.matchAll(/Project\([^)]*\)\s*=\s*"[^"]*",\s*"([^"]+)\.(cs|vb|fs)proj"/g)].map(
          (m) => {
            const path = (m[1] ?? "").replace(/\\/g, "/");
            return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : path;
          },
        ),
      ),
    ].filter((u) => isDir(join(root, u)));
    if (units.length > 1) return { units: units.sort(), how: ".NET solution" };
  }
  const gowork = read(root, "go.work");
  if (gowork) {
    const block = /use\s*\(([^)]*)\)/s.exec(gowork)?.[1] ?? "";
    const units = expand(
      root,
      block
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    );
    if (units.length > 1) return { units, how: "Go workspace" };
  }
  return null;
}

function countFiles(abs: string, stopAt: number): number {
  let n = 0;
  walk(abs, 10, (_file, entry) => {
    if (entry.isFile()) n++;
    return n < stopAt;
  });
  return n;
}

export function detectUnits(root: string): RepoUnits {
  const found = workspace(root);
  if (found) return { ...found, units: found.units.slice(0, UNITS_MAX) };
  const total = countFiles(root, CHUNK_FILES + 1);
  if (total <= SMALL_REPO_FILES) return { units: ["."], how: "one small codebase" };
  const top = legacyModules(root);
  if (top.length > 1) return { units: top.slice(0, UNITS_MAX), how: "top source folders" };
  // One large codebase: read it in chunks, its biggest folder's children.
  const only = top[0];
  if (only && total > CHUNK_FILES) {
    const children = dirs(join(root, only)).map((d) => `${only}/${d}`);
    if (children.length > 1)
      return { units: children.slice(0, UNITS_MAX), how: "chunks of one large codebase" };
  }
  return { units: top.length ? top : ["."], how: "one codebase" };
}
