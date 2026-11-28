import { mostSevere } from "../../src/policy/assessment";
import { resolveAgainst } from "../../src/policy/paths";
import {
  classifyCommand,
  classifyRead,
  classifyWrite,
  type RiskAssessment,
  type RiskContext,
} from "../../src/policy/risk";
import { unknownWorkdirRisk, workdirRisk } from "../../src/policy/workdir";

export { levelAllows } from "../../src/policy/assessment";

/** Where a command runs: its working directory, and whether it is input typed into a terminal. */
export interface CommandFolder {
  cwd?: string | null;
  stdin?: boolean;
}

/**
 * The shared classifiers' verdict on a command, as the agent policies combine them: the folder it
 * runs in first, then the command line, with relative paths resolved from `cwd`.
 */
export function commandRisk(
  texts: string[],
  ctx: RiskContext,
  folder: CommandFolder = {},
): RiskAssessment {
  const lines = texts.filter(Boolean);
  const dir = folder.cwd ? resolveAgainst(folder.cwd, ctx) : undefined;
  const here = dir ? { ...ctx, dir } : ctx;
  const where = folder.stdin ? unknownWorkdirRisk(lines, ctx) : workdirRisk(lines, dir, ctx);
  return mostSevere([where, ...lines.map((text) => classifyCommand(text, here))]);
}

/** The verdict on writing each of `paths`, plus a root to write under; no paths can't be judged. */
export function patchRisk(
  paths: string[],
  grantRoot: string | null | undefined,
  ctx: RiskContext,
): RiskAssessment {
  const targets = [...paths, ...(grantRoot ? [grantRoot] : [])];
  if (targets.length === 0) {
    return { risky: true, action: "outside_worktree", reason: "Changes files it did not name" };
  }
  return mostSevere(targets.map((target) => classifyWrite(target, ctx)));
}

type FolderEntry = {
  path: { type: "path"; path: string } | { type: string };
  access: "read" | "write" | "none";
};

/** Folders an agent asks to read or write; entries by pattern can't be judged. */
export interface FolderPermissions {
  network?: unknown;
  fileSystem?: {
    read?: string[] | null;
    write?: string[] | null;
    entries?: FolderEntry[] | null;
  } | null;
}

/** The verdict on extra folder access an agent asks for. */
export function permissionsRisk(permissions: FolderPermissions, ctx: RiskContext): RiskAssessment {
  const fs = permissions.fileSystem;
  if (!fs) return { risky: false };
  const unknown: RiskAssessment = {
    risky: true,
    action: "outside_worktree",
    reason: "Asks for access to folders by pattern",
  };
  return mostSevere([
    ...(fs.write ?? []).map((p) => classifyWrite(p, ctx)),
    ...(fs.read ?? []).map((p) => classifyRead(p, ctx)),
    ...(fs.entries ?? []).map((entry) => {
      if (!("path" in entry.path)) return unknown;
      if (entry.access === "write") return classifyWrite(entry.path.path, ctx);
      return entry.access === "read"
        ? classifyRead(entry.path.path, ctx)
        : { risky: false as const };
    }),
  ]);
}
