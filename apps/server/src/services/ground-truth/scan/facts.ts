import type { FactLanguage, ProjectFacts, ToolRole } from "@codefactory/contracts";
import {
  CONFIG_FILES,
  isWorkflow,
  LANGUAGE_FILES,
  LOCKFILES,
  MAX_FILE_BYTES,
  MAX_LOCKFILE_BYTES,
  MAX_PACKAGES,
  MAX_SCRIPTS,
  MAX_TEST_LOCATIONS,
  MAX_TOOL_CONFIGS,
  PYPROJECT_TOOLS,
  TOOL_DEPENDENCIES,
} from "./names";
import {
  globMatcher,
  lockfileTypescript,
  type PackageJson,
  parsePackageJson,
  parsePnpmWorkspace,
  parseWorkflow,
  pytestPaths,
  testGlobs,
} from "./parse";
import { fingerprintOf, listWanted, type TreeEntry, type TreeSource } from "./tree";

/**
 * The ground-truth scan (§12.8): facts about a project from its manifests and config files, with
 * no model. Files are listed level by level and only the wanted names are read, so the same tree
 * always gives the same facts, in the same order.
 */
export async function scanTree(
  source: TreeSource,
): Promise<{ facts: ProjectFacts; fingerprint: string }> {
  const listing = await listWanted(source);
  const limits = [...listing.limits];
  const byPath = new Map(listing.files.map((f) => [f.path, f]));
  const texts = new Map<string, string | null>();
  const read = async (entry: TreeEntry, max = MAX_FILE_BYTES): Promise<string | null> => {
    if (!texts.has(entry.path)) {
      const text = await source.read(entry, max);
      if (text === null && entry.size !== null && entry.size > max) {
        limits.push(`${entry.path} is larger than ${Math.round(max / 1024)} KB and wasn't read`);
      }
      texts.set(entry.path, text);
    }
    return texts.get(entry.path) ?? null;
  };
  const readPath = async (path: string, max?: number) => {
    const e = byPath.get(path);
    return e ? read(e, max) : null;
  };
  const named = (re: RegExp) => listing.files.filter((f) => re.test(f.name));

  // Packages: the root and the workspace's members.
  const rootText = await readPath("package.json");
  const root = rootText ? parsePackageJson(rootText) : null;
  const packages = new Map<string, PackageJson>();
  if (root) packages.set(".", root);
  const workspaces = await readWorkspaces(root, readPath, listing.files, packages, limits);

  // Lockfiles and package managers.
  const packageManagers: ProjectFacts["packageManagers"] = [];
  for (const f of listing.files) {
    const pm = LOCKFILES[f.name];
    if (!pm) continue;
    const atRoot = !f.path.includes("/");
    const version =
      atRoot && root?.packageManager?.name === pm ? root.packageManager.version : null;
    packageManagers.push({ name: pm, version, source: { path: f.path } });
  }

  // Scripts.
  const scripts: ProjectFacts["scripts"] = [];
  for (const [dir, pkg] of packages) {
    for (const [name, command] of Object.entries(pkg.scripts).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      if (scripts.length >= MAX_SCRIPTS) break;
      scripts.push({ package: dir, name, command, source: { path: manifestOf(dir) } });
    }
  }
  if (scripts.length >= MAX_SCRIPTS)
    limits.push(`Only the first ${MAX_SCRIPTS} scripts are listed`);

  // Tools: config files first (they say more), then dependencies.
  const tools = new Map<string, ProjectFacts["tools"][number]>();
  const addTool = (tool: string, role: ToolRole, config: string | null, path: string) => {
    const key = `${tool}\0${role}`;
    const had = tools.get(key);
    if (!had) tools.set(key, { tool, role, config, source: { path } });
    else if (!had.config && config) tools.set(key, { ...had, config, source: { path } });
  };
  // Nearest the root first, so a tool's config is the root's when it has one.
  const byDepth = [...listing.files].sort(
    (a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path),
  );
  for (const f of byDepth) {
    for (const [re, tool, role] of CONFIG_FILES)
      if (re.test(f.name)) addTool(tool, role, f.path, f.path);
  }
  for (const [dir, pkg] of packages) {
    for (const dep of Object.keys(pkg.deps).sort()) {
      const role = TOOL_DEPENDENCIES[dep];
      if (role) addTool(dep, role, null, manifestOf(dir));
    }
  }
  const testLocations: ProjectFacts["testLocations"] = listing.testDirs.map((d) => ({
    pattern: `${d}/`,
    source: { path: d },
  }));
  for (const f of named(/^pyproject\.toml$/)) {
    const text = await read(f);
    if (!text) continue;
    for (const [re, tool, role] of PYPROJECT_TOOLS)
      if (re.test(text)) addTool(tool, role, f.path, f.path);
    for (const p of pytestPaths(text)) testLocations.push({ pattern: p, source: { path: f.path } });
  }
  for (const f of named(/^(vitest|jest|playwright)\.(config|workspace)\./)) {
    const text = await read(f);
    if (text)
      for (const g of testGlobs(text)) testLocations.push({ pattern: g, source: { path: f.path } });
  }

  // Languages and TypeScript.
  const languages = new Map<FactLanguage, string>();
  for (const f of listing.files) {
    for (const [re, lang] of LANGUAGE_FILES)
      if (re.test(f.name) && !languages.has(lang)) languages.set(lang, f.path);
  }
  const tsDecl = [...packages].find(([, p]) => p.deps.typescript);
  if (tsDecl && !languages.has("typescript")) languages.set("typescript", manifestOf(tsDecl[0]));
  if (languages.has("typescript")) languages.delete("javascript");
  let typescript: ProjectFacts["typescript"] = null;
  if (languages.has("typescript")) {
    const rootLock = listing.files.find(
      (f) =>
        !f.path.includes("/") &&
        ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"].includes(f.name),
    );
    const lockText = rootLock ? await read(rootLock, MAX_LOCKFILE_BYTES) : null;
    if (rootLock && lockText === null)
      limits.push(`The resolved TypeScript version wasn't read from ${rootLock.path}`);
    typescript = {
      declared: tsDecl?.[1].deps.typescript ?? null,
      resolved: rootLock && lockText ? lockfileTypescript(rootLock.name, lockText) : null,
      source: {
        path: tsDecl ? manifestOf(tsDecl[0]) : (languages.get("typescript") ?? "tsconfig.json"),
      },
    };
  }

  // CI.
  const ci: ProjectFacts["ci"] = [];
  for (const f of listing.files.filter((x) => isWorkflow(x.path))) {
    const text = await read(f);
    const wf = text ? parseWorkflow(text) : null;
    if (wf) ci.push({ workflow: f.path, ...wf });
  }

  const facts: ProjectFacts = {
    ref: source.ref,
    languages: [...languages]
      .map(([name, path]) => ({ name, source: { path } }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    typescript,
    packageManagers,
    workspaces,
    scripts,
    tools: [...tools.values()].sort(
      (a, b) => a.tool.localeCompare(b.tool) || a.role.localeCompare(b.role),
    ),
    ci,
    testLocations: dedupe(testLocations, (t) => t.pattern).slice(0, MAX_TEST_LOCATIONS),
    toolConfigs: toolConfigs(listing.files, limits),
    limits,
  };
  return { facts, fingerprint: fingerprintOf(listing.files) };
}

function manifestOf(dir: string): string {
  return dir === "." ? "package.json" : `${dir}/package.json`;
}

function dedupe<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((t) => {
    const k = key(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function readWorkspaces(
  root: PackageJson | null,
  readPath: (path: string) => Promise<string | null>,
  files: readonly TreeEntry[],
  packages: Map<string, PackageJson>,
  limits: string[],
): Promise<ProjectFacts["workspaces"]> {
  const pnpmText = await readPath("pnpm-workspace.yaml");
  const pnpm = pnpmText ? parsePnpmWorkspace(pnpmText) : null;
  const patterns = pnpm ?? root?.workspaces ?? null;
  if (!patterns || patterns.length === 0) return null;
  const rootLock = files.find((f) => !f.path.includes("/") && LOCKFILES[f.name]);
  const lockPm = rootLock ? LOCKFILES[rootLock.name] : undefined;
  const tool: "pnpm" | "npm" | "yarn" | "bun" = pnpm
    ? "pnpm"
    : lockPm === "yarn" || lockPm === "bun"
      ? lockPm
      : "npm";
  const include = patterns.filter((p) => !p.startsWith("!")).map(globMatcher);
  const exclude = patterns.filter((p) => p.startsWith("!")).map((p) => globMatcher(p.slice(1)));
  const members: Array<{ path: string; name: string | null }> = [];
  for (const f of files) {
    if (f.name !== "package.json" || !f.path.includes("/")) continue;
    const dir = f.path.slice(0, -"/package.json".length);
    if (!include.some((m) => m(dir)) || exclude.some((m) => m(dir))) continue;
    if (members.length >= MAX_PACKAGES) {
      limits.push(`Only the first ${MAX_PACKAGES} workspace packages are read`);
      break;
    }
    const text = await readPath(f.path);
    const pkg = text ? parsePackageJson(text) : null;
    if (pkg) packages.set(dir, pkg);
    members.push({ path: dir, name: pkg?.name ?? null });
  }
  return {
    tool,
    patterns,
    packages: members,
    source: { path: pnpm ? "pnpm-workspace.yaml" : "package.json" },
  };
}

/**
 * Tool config files, the ones a change to should come to a person: those at the root by path,
 * deeper ones once per name as `**\/<name>`, so a monorepo doesn't list hundreds.
 */
function toolConfigs(files: readonly TreeEntry[], limits: string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (!CONFIG_FILES.some(([re]) => re.test(f.name)) && !/^tsconfig\..+\.json$/.test(f.name))
      continue;
    out.add(f.path.includes("/") ? `**/${f.name}` : f.path);
  }
  const all = [...out].sort();
  if (all.length > MAX_TOOL_CONFIGS)
    limits.push(`Only the first ${MAX_TOOL_CONFIGS} tool configs are listed`);
  return all.slice(0, MAX_TOOL_CONFIGS);
}
