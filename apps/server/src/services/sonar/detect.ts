import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { SONAR_KEYS_MAX, type SonarDetectResponse, SonarProjectKey } from "@codefactory/contracts";
import type { Exec } from "../exec";

/**
 * Find a repository's Sonar project keys in its files (`docs/sonar.md`): each
 * `sonar-project.properties` (its folder is the one it analyses, unless it names
 * `sonar.projectBaseDir`), and the scanner arguments in GitHub workflows. The person confirms the
 * list in Settings before it is saved.
 */

type Found = SonarDetectResponse["keys"][number];

const MAX_FILE_BYTES = 256 * 1024;

/** `sonar.projectKey` and `sonar.projectBaseDir` in a properties file. */
export function parseProperties(text: string, file: string): Found[] {
  const value = (name: string) => {
    const re = new RegExp(`^\\s*${name.replace(/\./g, "\\.")}\\s*[=:]\\s*(.+?)\\s*$`, "m");
    return text.match(re)?.[1] ?? null;
  };
  const key = value("sonar.projectKey");
  if (!key || !SonarProjectKey.safeParse(key).success) return [];
  const folder = posix.dirname(file) === "." ? "" : posix.dirname(file);
  const base = value("sonar.projectBaseDir");
  const path = base ? posix.normalize(posix.join(folder, base)).replace(/^\.\/?|\/$/g, "") : folder;
  return [{ path: path === "." ? "" : path, key, source: file }];
}

/**
 * Scanner arguments in a workflow: `-Dsonar.projectKey=…` (with `-Dsonar.projectBaseDir=…`), or
 * `projectKey: …` / `projectBaseDir: …` inputs. Keys and folders are paired in order; a key with
 * no folder covers the repository.
 */
export function parseWorkflow(text: string, file: string): Found[] {
  const keys = [
    ...text.matchAll(
      /(?:-Dsonar\.projectKey=|sonar\.projectKey\s*[=:]\s*)["']?([A-Za-z0-9_.:-]+)/g,
    ),
  ].map((m) => m[1] ?? "");
  const bases = [
    ...text.matchAll(/(?:-Dsonar\.projectBaseDir=|projectBaseDir\s*:\s*)["']?([^\s"']+)/g),
  ].map((m) => (m[1] ?? "").replace(/^\.\/?|\/$/g, ""));
  return keys
    .filter((k) => SonarProjectKey.safeParse(k).success)
    .map((key, i) => ({
      path: keys.length === bases.length && !bases[i]?.includes("$") ? (bases[i] ?? "") : "",
      key,
      source: file,
    }));
}

/** One entry per key, the first found; at most `SONAR_KEYS_MAX`, sorted by folder. */
export function mergeFound(found: readonly Found[]): Found[] {
  const seen = new Map<string, Found>();
  for (const f of found) if (!seen.has(f.key)) seen.set(f.key, f);
  return [...seen.values()]
    .sort((a, b) => a.path.localeCompare(b.path) || a.key.localeCompare(b.key))
    .slice(0, SONAR_KEYS_MAX);
}

/** The keys found in the repository at `root`, from the files git tracks. */
export async function detectSonarKeys(exec: Exec, root: string): Promise<Found[]> {
  const listed = await exec(
    "git",
    [
      "ls-files",
      "-z",
      "--",
      ":(glob)**/sonar-project.properties",
      ":(glob).github/workflows/*.yml",
      ":(glob).github/workflows/*.yaml",
    ],
    { cwd: root, timeoutMs: 30_000 },
  );
  if (listed.code !== 0) return [];
  const files = listed.stdout.split("\0").filter(Boolean).slice(0, 500);
  const found: Found[] = [];
  for (const file of files) {
    let text: string;
    try {
      const buf = await readFile(join(root, file));
      if (buf.length > MAX_FILE_BYTES) continue;
      text = buf.toString("utf8");
    } catch {
      continue;
    }
    found.push(
      ...(file.endsWith(".properties") ? parseProperties(text, file) : parseWorkflow(text, file)),
    );
  }
  return mergeFound(found);
}
