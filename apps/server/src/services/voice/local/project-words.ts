import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Project words for Selfvoice (`voice.dictation.projectWords`): before each clip the speech
 * model gets a short hint prompt, so technical words come out spelled the way the project spells
 * them. The prompt names the project, its package's dependencies and scripts (from the
 * `package.json` at its root, read only, never run) and a fixed list of everyday coding terms.
 */

/** Words spoken in most coding sessions that small speech models tend to mangle. */
const CODING_TERMS = [
  "TypeScript",
  "JavaScript",
  "React",
  "Node.js",
  "npm",
  "pnpm",
  "API",
  "JSON",
  "YAML",
  "CLI",
  "UI",
  "CI",
  "PR",
  "repo",
  "commit",
  "rebase",
  "merge",
  "branch",
  "worktree",
  "refactor",
  "linter",
  "typecheck",
  "endpoint",
  "async",
  "await",
  "null",
  "undefined",
  "config",
  "env",
  "stdout",
  "localhost",
];

/** The prompt stays well inside the model's prompt window (about 224 tokens). */
const MAX_CHARS = 600;
/** A `package.json` larger than this isn't read. */
const MAX_PACKAGE_BYTES = 256 * 1024;

/** `@scope/name` -> `name`; separators read as spaces, the way the words are spoken. */
function spoken(name: string): string {
  return (name.split("/").pop() ?? name).replace(/[-_.:]+/g, " ").trim();
}

function keysOf(value: unknown): string[] {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
}

/** The hint prompt for a project, from its name and its parsed `package.json` (if any). Pure. */
export function projectGlossary(name: string, pkg: unknown): string {
  const words = new Set<string>();
  const add = (word: string) => {
    if (word && words.size < 120) words.add(word);
  };
  add(name.trim());
  const json = pkg && typeof pkg === "object" ? (pkg as Record<string, unknown>) : {};
  for (const key of ["dependencies", "devDependencies"]) {
    for (const dep of keysOf(json[key])) add(spoken(dep));
  }
  for (const script of keysOf(json.scripts)) add(spoken(script));
  for (const term of CODING_TERMS) add(term);
  let text = "Glossary:";
  for (const word of words) {
    const next = `${text} ${word},`;
    if (next.length > MAX_CHARS) break;
    text = next;
  }
  return `${text.replace(/,$/, "")}.`;
}

const cache = new Map<string, { mtimeMs: number; prompt: string }>();

/**
 * The hint prompt for a project, cached until its name or `package.json` changes. A missing,
 * oversized or broken `package.json` leaves the project's name and the coding terms.
 */
export function projectPrompt(project: { name: string; path: string }): string {
  const file = join(project.path, "package.json");
  const key = `${file}\n${project.name}`;
  let mtimeMs = 0;
  let pkg: unknown = null;
  try {
    const stat = statSync(file);
    mtimeMs = stat.mtimeMs;
    const hit = cache.get(key);
    if (hit && hit.mtimeMs === mtimeMs) return hit.prompt;
    if (stat.size <= MAX_PACKAGE_BYTES) pkg = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    pkg = null;
  }
  const prompt = projectGlossary(project.name, pkg);
  if (mtimeMs) cache.set(key, { mtimeMs, prompt });
  return prompt;
}
