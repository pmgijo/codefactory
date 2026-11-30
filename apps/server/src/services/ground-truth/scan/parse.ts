import { parse as parseYaml } from "yaml";

/**
 * Small, pure readers for the files the ground-truth scan reads (§12.8). Each returns only the
 * few fields the facts need, and nothing for a file it can't parse.
 */

export interface PackageJson {
  name: string | null;
  scripts: Record<string, string>;
  /** Dependency and devDependency names with their declared ranges. */
  deps: Record<string, string>;
  /** `workspaces` globs, from the array or `{ packages }` form. */
  workspaces: string[] | null;
  /** `packageManager`: `pnpm@10.12.1` gives `{ name: "pnpm", version: "10.12.1" }`. */
  packageManager: { name: string; version: string } | null;
}

function record(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === "string") out[k] = v;
  return out;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function parsePackageJson(text: string): PackageJson | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  const ws = o.workspaces;
  const workspaces = Array.isArray(ws)
    ? strings(ws)
    : ws && typeof ws === "object"
      ? strings((ws as Record<string, unknown>).packages)
      : null;
  const pm =
    typeof o.packageManager === "string" ? /^([a-z]+)@([^+\s]+)/.exec(o.packageManager) : null;
  return {
    name: typeof o.name === "string" ? o.name : null,
    scripts: record(o.scripts),
    deps: { ...record(o.devDependencies), ...record(o.dependencies) },
    workspaces,
    packageManager: pm?.[1] && pm[2] ? { name: pm[1], version: pm[2] } : null,
  };
}

/** The `packages:` globs of `pnpm-workspace.yaml`. */
export function parsePnpmWorkspace(text: string): string[] | null {
  try {
    const doc = parseYaml(text) as { packages?: unknown } | null;
    return strings(doc?.packages);
  } catch {
    return null;
  }
}

export interface Workflow {
  name: string | null;
  jobs: Array<{ id: string; name: string | null; runs: string[] }>;
}

/** A GitHub Actions workflow's name and, per job, its `run:` lines (multi-line steps split). */
export function parseWorkflow(text: string): Workflow | null {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== "object") return null;
  const o = doc as Record<string, unknown>;
  const jobs: Workflow["jobs"] = [];
  const raw = o.jobs && typeof o.jobs === "object" ? (o.jobs as Record<string, unknown>) : {};
  for (const [id, job] of Object.entries(raw)) {
    const j = (job ?? {}) as Record<string, unknown>;
    const runs: string[] = [];
    for (const step of Array.isArray(j.steps) ? j.steps : []) {
      const run = (step as Record<string, unknown> | null)?.run;
      if (typeof run !== "string") continue;
      for (const line of run.split("\n")) {
        const t = line.trim();
        if (t && !t.startsWith("#")) runs.push(t.slice(0, 2000));
      }
    }
    jobs.push({ id, name: typeof j.name === "string" ? j.name : null, runs });
  }
  return { name: typeof o.name === "string" ? o.name : null, jobs };
}

/** The resolved TypeScript version a root lockfile records, or null. */
export function lockfileTypescript(lockfile: string, text: string): string | null {
  const patterns: Record<string, RegExp> = {
    "pnpm-lock.yaml":
      /\n\s+typescript:\s*\n\s+specifier:[^\n]*\n\s+version:\s*'?(\d+\.\d+\.\d+[^\s'(]*)/,
    "package-lock.json": /"node_modules\/typescript":\s*\{\s*"version":\s*"(\d+\.\d+\.\d+[^"]*)"/,
    "yarn.lock": /\n"?typescript@[^\n]*:\s*\n\s+version:?\s*"?(\d+\.\d+\.\d+[^"\s]*)/,
    "bun.lock": /"typescript":\s*\["typescript@(\d+\.\d+\.\d+[^"]*)"/,
  };
  const re = patterns[lockfile];
  return re ? (re.exec(text)?.[1] ?? null) : null;
}

/** String literals in a test runner config's `include` / `testMatch` arrays. */
export function testGlobs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(
    /\b(?:include|testMatch|testDir)\s*:\s*(\[[^\]]*\]|["'`][^"'`]+["'`])/g,
  )) {
    for (const s of (m[1] ?? "").matchAll(/["'`]([^"'`]+)["'`]/g)) if (s[1]) out.push(s[1]);
  }
  return out;
}

/** `testpaths` of `[tool.pytest.ini_options]` in `pyproject.toml`. */
export function pytestPaths(text: string): string[] {
  const m = /^testpaths\s*=\s*\[([^\]]*)\]/m.exec(text);
  return m?.[1]
    ? [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1] ?? "").filter(Boolean)
    : [];
}

/** A workspace glob as a matcher on folder paths (`*` one segment, `**` any). */
export function globMatcher(glob: string): (path: string) => boolean {
  const clean = glob.replace(/^\.\//, "").replace(/\/+$/, "");
  const re = clean
    .split("/")
    .map((seg) =>
      seg === "**" ? "(?:.+)" : seg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"),
    )
    .join("/");
  const regex = new RegExp(`^${re}$`);
  return (path) => regex.test(path);
}
