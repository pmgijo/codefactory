import type {
  GateProposal,
  OmittedGate,
  ProjectFacts,
  ProposedGate,
  ProposedProtectedPath,
} from "./ground-truth";
import type { ProjectCheck } from "./project-config";

/**
 * The gate preset for TypeScript projects (§12.8, design §5.7), as a pure function of the facts,
 * so the server and the UI's mock propose the same gates for the same facts. Commands run tools
 * the project already has through its own package manager, never a download (`dlx`); a tool it
 * lacks is named in `needsInstall`, and nothing is installed by CodeFactory.
 */

/** `eslint-plugin-sonarjs` and `typescript-eslint` declare support for TypeScript below this. */
export const ESLINT_TS_LIMIT = { major: 6, minor: 1 } as const;

/** How long the test gate may run (30 minutes). */
export const TEST_GATE_TIMEOUT_SEC = 1800;

type JsPm = "pnpm" | "npm" | "yarn" | "bun";

/** `major.minor` of a version or the lowest version a range allows; null when it can't tell. */
export function parseMinVersion(
  text: string | null | undefined,
): { major: number; minor: number } | null {
  if (!text) return null;
  const first = text.trim().split(/\s*\|\|\s*/)[0] ?? "";
  const m = /^(?:[~^]|>=|=)?\s*v?(\d+)(?:\.(\d+|x|\*))?/.exec(first);
  if (!m?.[1]) return null;
  const minor = m[2] && /^\d+$/.test(m[2]) ? Number(m[2]) : 0;
  return { major: Number(m[1]), minor };
}

/**
 * The TypeScript version the ESLint rule reads: the lockfile's resolved version, else the lowest
 * the declared range allows. Null when neither says.
 */
export function typescriptVersion(
  facts: ProjectFacts,
): { major: number; minor: number; text: string } | null {
  const ts = facts.typescript;
  if (!ts) return null;
  const text = ts.resolved ?? ts.declared;
  const v = parseMinVersion(text);
  return v && text ? { ...v, text } : null;
}

function atLeast(v: { major: number; minor: number }, limit: { major: number; minor: number }) {
  return v.major > limit.major || (v.major === limit.major && v.minor >= limit.minor);
}

/** The root's JavaScript package manager: a lockfile at the root, else npm. */
export function rootPackageManager(facts: ProjectFacts): { name: JsPm; version: string | null } {
  const js = new Set(["pnpm", "npm", "yarn", "bun"]);
  const root = facts.packageManagers.find((p) => js.has(p.name) && !p.source.path.includes("/"));
  return root ? { name: root.name as JsPm, version: root.version } : { name: "npm", version: null };
}

function execPrefix(pm: JsPm): string {
  if (pm === "pnpm") return "pnpm exec";
  if (pm === "yarn") return "yarn";
  if (pm === "bun") return "bun run";
  return "npx --no-install";
}

function runScript(pm: JsPm, name: string): string {
  return pm === "npm" ? `npm run ${name}` : `${pm} run ${name}`;
}

const NPM_DEFAULT_TEST = /no test specified/;

function rootScript(facts: ProjectFacts, names: readonly string[]) {
  for (const name of names) {
    const s = facts.scripts.find((x) => x.package === "." && x.name === name);
    if (s && !(name === "test" && NPM_DEFAULT_TEST.test(s.command))) return s;
  }
  return undefined;
}

function hasTool(facts: ProjectFacts, tool: string): boolean {
  return facts.tools.some((t) => t.tool === tool);
}

function missing(facts: ProjectFacts, tools: readonly string[]): string[] {
  return tools.filter((t) => !hasTool(facts, t));
}

/** The CI job whose `run:` lines match, named as GitHub names its check (job name, else id). */
function ciCheckFor(facts: ProjectFacts, needles: readonly RegExp[]): string | undefined {
  for (const wf of facts.ci) {
    for (const job of wf.jobs) {
      if (job.runs.some((line) => needles.some((n) => n.test(line)))) return job.name ?? job.id;
    }
  }
  return undefined;
}

function scriptNeedle(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b(?:pnpm|npm|yarn|bun)(?:\\s+-\\S+)*\\s+(?:run\\s+)?${escaped}(?:\\s|$)`);
}

function gate(
  base: Omit<ProposedGate, "ciCheck">,
  facts: ProjectFacts,
  needles: readonly RegExp[],
): ProposedGate {
  const ciCheck = ciCheckFor(facts, needles);
  return ciCheck ? { ...base, ciCheck } : base;
}

function auditCommand(pm: { name: JsPm; version: string | null }): string | null {
  if (pm.name === "pnpm") return "pnpm audit --prod";
  if (pm.name === "npm") return "npm audit --omit=dev";
  if (pm.name === "yarn") {
    const major = parseMinVersion(pm.version)?.major ?? 1;
    return major >= 2
      ? "yarn npm audit --environment production"
      : "yarn audit --groups dependencies";
  }
  return null;
}

function protectedPaths(facts: ProjectFacts): ProposedProtectedPath[] {
  const out: ProposedProtectedPath[] = facts.toolConfigs.map((path) => ({
    glob: path,
    reason: "A gate's tool config: a change to it could weaken the gate",
  }));
  if (facts.ci.length > 0) {
    out.push({
      glob: ".github/workflows/**",
      reason: "CI workflows: the checks GitHub runs on every pull request",
    });
  }
  const seen = new Set<string>();
  return out.filter((p) => {
    if (seen.has(p.glob)) return false;
    seen.add(p.glob);
    return true;
  });
}

/**
 * The gates the scan proposes for these facts (§5.7). Only TypeScript projects get the preset;
 * others get their protected paths and one omitted row that says so.
 */
export function proposeGates(facts: ProjectFacts): GateProposal {
  const omitted: OmittedGate[] = [];
  const gates: ProposedGate[] = [];
  const paths = protectedPaths(facts);
  if (!facts.languages.some((l) => l.name === "typescript")) {
    omitted.push({
      id: "preset",
      tool: "Gate preset",
      reason: "The preset is for TypeScript projects; no TypeScript was found in the manifests",
    });
    return { gates, omitted, protectedPaths: paths };
  }
  const rootPackage =
    facts.typescript?.source.path === "package.json" ||
    facts.scripts.some((s) => s.package === ".") ||
    facts.toolConfigs.includes("tsconfig.json");
  if (!rootPackage) {
    const where =
      facts.languages.find((l) => l.name === "typescript")?.source.path ?? "a subfolder";
    omitted.push({
      id: "preset",
      tool: "Gate preset",
      reason: `TypeScript is only in subfolders (${where}): the preset runs from a root package.json, and this repository has none. Add gates by hand for that folder`,
    });
    return { gates, omitted, protectedPaths: paths };
  }
  const pm = rootPackageManager(facts);
  const exec = execPrefix(pm.name);
  const pkg = facts.packageManagers.find((p) => !p.source.path.includes("/"))?.source.path;
  const rootSources = ["package.json", ...(pkg ? [pkg] : [])];

  // Lint. A fast linter script runs every turn. ESLint is too slow for every turn: the project's
  // ESLint script runs once per head, and Oxlint takes the turn (§5.7).
  const lint = rootScript(facts, ["lint"]);
  const slowLint = lint !== undefined && /\beslint\b/.test(lint.command);
  if (lint) {
    gates.push(
      gate(
        {
          id: slowLint ? "lint-pr" : "lint",
          name: slowLint ? "Lint (ESLint)" : "Lint",
          kind: "lint",
          stage: slowLint ? "pr" : "turn",
          command: runScript(pm.name, lint.name),
          tool: "the project's lint script",
          reason: slowLint
            ? `The project's own linter (${lint.command}), once per pushed head: ESLint is too slow to run after every turn`
            : `The project's own linter (${lint.command}), run after each turn`,
          needsInstall: [],
          sources: [lint.source.path],
        },
        facts,
        [scriptNeedle(lint.name)],
      ),
    );
  }
  if (!lint || slowLint) {
    gates.push(
      gate(
        {
          id: "lint",
          name: "Lint",
          kind: "lint",
          stage: "turn",
          command: `${exec} oxlint --deny-warnings`,
          tool: "Oxlint",
          reason: slowLint
            ? "Fast enough to run after each turn, so a builder hears about lint problems before the slower ESLint run"
            : "Fast enough to run after each turn: correctness, style and type-aware rules",
          needsInstall: missing(facts, ["oxlint"]),
          sources: rootSources,
        },
        facts,
        [/\boxlint\b/],
      ),
    );
  }

  // Types, every turn.
  const types = rootScript(facts, ["typecheck", "type-check", "check-types", "types", "tsc"]);
  const rootTsconfig = facts.toolConfigs.includes("tsconfig.json");
  if (types) {
    gates.push(
      gate(
        {
          id: "types",
          name: "Types",
          kind: "types",
          stage: "turn",
          command: runScript(pm.name, types.name),
          tool: "the project's type check",
          reason: `The project's own type check (${types.command})`,
          needsInstall: [],
          sources: [types.source.path],
        },
        facts,
        [scriptNeedle(types.name), /\btsc\b.*--noEmit/],
      ),
    );
  } else if (rootTsconfig) {
    gates.push(
      gate(
        {
          id: "types",
          name: "Types",
          kind: "types",
          stage: "turn",
          command: `${exec} tsc --noEmit`,
          tool: "TypeScript",
          reason: "The root tsconfig.json, checked without emitting",
          needsInstall: missing(facts, ["typescript"]),
          sources: ["tsconfig.json"],
        },
        facts,
        [/\btsc\b.*--noEmit/],
      ),
    );
  } else {
    omitted.push({
      id: "types",
      tool: "Type check",
      reason:
        "No type-check script and no root tsconfig.json: add a script that checks every package",
    });
  }

  // Tests, once per head.
  const test = rootScript(facts, ["test"]);
  if (test) {
    gates.push(
      gate(
        {
          id: "tests",
          name: "Tests",
          kind: "tests",
          stage: "pr",
          command: runScript(pm.name, "test"),
          timeoutSec: TEST_GATE_TIMEOUT_SEC,
          tool: "the project's tests",
          reason: `The project's own tests (${test.command}), once per pushed head`,
          needsInstall: [],
          sources: [test.source.path],
        },
        facts,
        [scriptNeedle("test")],
      ),
    );
  } else {
    omitted.push({
      id: "tests",
      tool: "Tests",
      reason: "No test script in the root package.json",
    });
  }

  // ESLint with the Sonar and security plugins, unless TypeScript is too new for them.
  const tsv = typescriptVersion(facts);
  if (tsv && atLeast(tsv, ESLINT_TS_LIMIT)) {
    omitted.push({
      id: "eslint",
      tool: "ESLint with eslint-plugin-sonarjs and eslint-plugin-security",
      reason: `eslint-plugin-sonarjs and typescript-eslint declare support for TypeScript below ${ESLINT_TS_LIMIT.major}.${ESLINT_TS_LIMIT.minor}; this project uses ${tsv.text}. Oxlint's type-aware rules run on newer TypeScript.`,
    });
  } else if (slowLint) {
    const plugins = missing(facts, ["eslint-plugin-sonarjs", "eslint-plugin-security"]);
    omitted.push({
      id: "eslint",
      tool: "ESLint with eslint-plugin-sonarjs and eslint-plugin-security",
      reason:
        plugins.length > 0
          ? `The project's lint script already runs ESLint once per head: add ${plugins.join(" and ")} to its config instead of a second ESLint run`
          : "The project's lint script already runs ESLint with these plugins once per head",
    });
  } else {
    const hasConfig = facts.tools.some((t) => t.tool === "eslint" && t.config);
    gates.push(
      gate(
        {
          id: "eslint",
          name: "Sonar and security rules",
          kind: "quality",
          stage: "pr",
          command: `${exec} eslint .`,
          tool: "ESLint with eslint-plugin-sonarjs and eslint-plugin-security",
          reason: [
            "Sonar's bug, code-smell and complexity rules, hard-coded secrets and Node security patterns",
            hasConfig ? null : "needs an ESLint config that enables both plugins",
            tsv
              ? null
              : "check the TypeScript version first: the plugins support TypeScript below 6.1",
          ]
            .filter(Boolean)
            .join("; "),
          needsInstall: missing(facts, [
            "eslint",
            "eslint-plugin-sonarjs",
            "eslint-plugin-security",
          ]),
          sources: rootSources,
        },
        facts,
        [/\beslint\b/],
      ),
    );
  }

  gates.push(
    gate(
      {
        id: "jscpd",
        name: "Copy-paste",
        kind: "quality",
        stage: "pr",
        command: `${exec} jscpd --exitCode 1 --gitignore .`,
        tool: "jscpd",
        reason: "Code copied across files",
        needsInstall: missing(facts, ["jscpd"]),
        sources: rootSources,
      },
      facts,
      [/\bjscpd\b/],
    ),
    gate(
      {
        id: "knip",
        name: "Unused code",
        kind: "quality",
        stage: "pr",
        command: `${exec} knip`,
        tool: "knip",
        reason: "Unused files, exports and dependencies",
        needsInstall: missing(facts, ["knip"]),
        sources: rootSources,
      },
      facts,
      [/\bknip\b/],
    ),
  );

  const audit = auditCommand(pm);
  if (audit) {
    gates.push(
      gate(
        {
          id: "audit",
          name: "Dependencies",
          kind: "security",
          stage: "pr",
          command: audit,
          tool: `${pm.name} audit`,
          reason: "Known vulnerable production dependencies",
          needsInstall: [],
          sources: rootSources,
        },
        facts,
        [/\b(?:pnpm|npm|yarn)\b.*\baudit\b/],
      ),
    );
  } else {
    omitted.push({
      id: "audit",
      tool: "Dependency audit",
      reason: `${pm.name} has no audit command`,
    });
  }
  return { gates, omitted, protectedPaths: paths };
}

/** A proposed gate as it is written into `.codefactory/project.json`: the check fields only. */
export function gateAsCheck(gate: ProposedGate): ProjectCheck {
  const { id: _id, tool: _tool, reason: _reason, needsInstall: _n, sources: _s, ...check } = gate;
  return check;
}

/** The facts as labelled lines, the form `diffFacts` compares and the page lists. */
export function factLines(facts: ProjectFacts): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of facts.languages) out.set(`Language ${l.name}`, l.source.path);
  if (facts.typescript) {
    const t = facts.typescript;
    out.set(
      "TypeScript",
      [t.resolved, t.declared && `declared ${t.declared}`].filter(Boolean).join(", "),
    );
  }
  for (const p of facts.packageManagers) {
    out.set(`Package manager ${p.name} (${p.source.path})`, p.version ?? "present");
  }
  if (facts.workspaces) {
    out.set("Workspace", `${facts.workspaces.tool}: ${facts.workspaces.patterns.join(", ")}`);
    for (const p of facts.workspaces.packages) out.set(`Package ${p.path}`, p.name ?? "(unnamed)");
  }
  for (const s of facts.scripts) out.set(`Script ${s.name} (${s.package})`, s.command);
  for (const t of facts.tools) out.set(`Tool ${t.tool} (${t.role})`, t.config ?? t.source.path);
  for (const wf of facts.ci) {
    for (const j of wf.jobs) out.set(`CI ${wf.workflow} job ${j.id}`, j.runs.join(" && "));
  }
  for (const t of facts.testLocations) out.set(`Tests ${t.pattern}`, t.source.path);
  return out;
}

/** What changed from `before` to `after`, in a stable order: removed, changed, added. */
export function diffFacts(
  before: ProjectFacts,
  after: ProjectFacts,
): Array<{
  kind: "added" | "removed" | "changed";
  fact: string;
  before: string | null;
  after: string | null;
}> {
  const a = factLines(before);
  const b = factLines(after);
  const out: ReturnType<typeof diffFacts> = [];
  for (const [k, v] of [...a].sort(([x], [y]) => x.localeCompare(y))) {
    const now = b.get(k);
    if (now === undefined) out.push({ kind: "removed", fact: k, before: v, after: null });
    else if (now !== v) out.push({ kind: "changed", fact: k, before: v, after: now });
  }
  for (const [k, v] of [...b].sort(([x], [y]) => x.localeCompare(y))) {
    if (!a.has(k)) out.push({ kind: "added", fact: k, before: null, after: v });
  }
  return out;
}
