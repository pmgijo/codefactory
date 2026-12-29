import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type ApplyGatesResponse,
  gateAsCheck,
  MAX_PROJECT_CHECKS,
  type ProjectCheck,
  ProjectConfigFile,
  type ProposedGate,
} from "@codefactory/contracts";
import { replaceFileSync } from "../../replace-file";
import { badRequest } from "../errors";

/** The project's config file, relative to its folder. */
export const PROJECT_CONFIG_FILE = ".codefactory/project.json";

/** The checks' commands as the file has them now; empty when there is no valid file. */
export function currentCheckCommands(projectPath: string): string[] {
  const raw = readRaw(join(projectPath, PROJECT_CONFIG_FILE));
  if (!raw) return [];
  const parsed = ProjectConfigFile.safeParse(raw);
  if (!parsed.success) return [];
  return parsed.data.checks.map((c) => (typeof c === "string" ? c : c.command));
}

function readRaw(file: string): Record<string, unknown> | null {
  if (!existsSync(file)) return null;
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Write chosen gates into `.codefactory/project.json` (§12.8 Apply), only at a person's request.
 * Every other key, unknown ones included, is kept as it is; a gate whose command is already a
 * check is left alone; the file never holds more than `MAX_PROJECT_CHECKS`. Nothing is installed,
 * run or committed: committing the file is the person's.
 */
export function applyGates(
  projectPath: string,
  gates: readonly ProposedGate[],
): ApplyGatesResponse {
  return applyChecks(projectPath, gates.map(gateAsCheck));
}

/**
 * Write checks into `.codefactory/project.json`, as `applyGates` does: only at a person's request,
 * every other key kept, a command that is already a check left alone, never more than
 * `MAX_PROJECT_CHECKS`. Also how a lesson becomes a gate (`factory/lesson-gates.ts`).
 */
export function applyChecks(
  projectPath: string,
  wanted: readonly ProjectCheck[],
): ApplyGatesResponse {
  const file = join(projectPath, PROJECT_CONFIG_FILE);
  const exists = existsSync(file);
  const raw = readRaw(file);
  if (exists && !raw) {
    throw badRequest(
      `${PROJECT_CONFIG_FILE} isn't valid JSON: fix it first, then apply the gates`,
      "project_config_invalid",
    );
  }
  const config = raw ?? {};
  const checks: unknown[] = Array.isArray(config.checks) ? [...config.checks] : [];
  const commands = new Set(
    checks.map((c) =>
      typeof c === "string" ? c.trim() : ((c as { command?: string } | null)?.command ?? "").trim(),
    ),
  );
  const added: ProjectCheck[] = [];
  const skipped: ApplyGatesResponse["skipped"] = [];
  for (const check of wanted) {
    if (commands.has(check.command)) {
      skipped.push({ command: check.command, reason: "Already one of the project's checks" });
      continue;
    }
    if (checks.length >= MAX_PROJECT_CHECKS) {
      skipped.push({
        command: check.command,
        reason: `A project has at most ${MAX_PROJECT_CHECKS} checks`,
      });
      continue;
    }
    checks.push(check);
    commands.add(check.command);
    added.push(check);
  }
  if (added.length > 0) {
    const next = { ...config, checks };
    // Refuse to write a file the server itself wouldn't read.
    const valid = ProjectConfigFile.safeParse(next);
    if (!valid.success) {
      throw badRequest(
        `${PROJECT_CONFIG_FILE} wouldn't be valid with these gates: ${valid.error.issues[0]?.message ?? "invalid"}`,
        "project_config_invalid",
      );
    }
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    replaceFileSync(tmp, file);
  }
  return { added, skipped, file: PROJECT_CONFIG_FILE };
}
