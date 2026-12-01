import { z } from "zod";
import { ProviderId } from "./common";

/** Dev-server definition in `.codefactory/project.json`. */
export const DevServerConfig = z.object({
  /** Shell command that starts the dev server, e.g. `pnpm dev`. */
  command: z.string().min(1),
  /** Port the dev server listens on, when known (used for discovery). */
  port: z.int().min(1).max(65535).optional(),
  /** Working directory relative to the repo root. */
  cwd: z.string().optional(),
});
export type DevServerConfig = z.infer<typeof DevServerConfig>;

/** How long a check may run when it sets no `timeoutSec` (10 minutes). */
export const CHECK_DEFAULT_TIMEOUT_SEC = 600;
/** Longest timeout a check may set (1 hour). */
export const CHECK_MAX_TIMEOUT_SEC = 3600;
/** Most checks a project may define. */
export const MAX_PROJECT_CHECKS = 20;

/** What a gate checks; it labels the gate and, from a later step, picks the merge check it feeds. */
export const GateKind = z.enum(["lint", "types", "tests", "security", "quality", "other"]);
export type GateKind = z.infer<typeof GateKind>;

/**
 * When a gate runs: `turn`, after a turn that changed the worktree, or `pr`, once per head pushed
 * to the pull request. A check that sets none is a `turn` gate (`gateStage`).
 */
export const GateStage = z.enum(["turn", "pr"]);
export type GateStage = z.infer<typeof GateStage>;

/**
 * One of a project's checks (§9 Project checks): a command such as `pnpm typecheck` or
 * `pnpm test` that passes when it exits 0. CodeFactory runs it in a session's working directory
 * after each turn when the session keeps going until checks pass. `name`, `kind`, `stage` and
 * `ciCheck` make it a gate (§9 Gates); a check that sets none behaves as it always did.
 */
export const ProjectCheck = z.object({
  /** Shell command, run in the session's working directory. */
  command: z.string().trim().min(1).max(2000),
  /** Kill the command after this many seconds. Default `CHECK_DEFAULT_TIMEOUT_SEC`. */
  timeoutSec: z.int().min(1).max(CHECK_MAX_TIMEOUT_SEC).optional(),
  /** What views call it; the command when absent (`gateName`). */
  name: z.string().trim().min(1).max(80).optional(),
  kind: GateKind.optional(),
  stage: GateStage.optional(),
  /**
   * The name of the CI check on GitHub that runs the same thing. The default-branch guard
   * (§10.1) reads that check's result on the default branch's head and runs nothing locally
   * when it has one.
   */
  ciCheck: z.string().trim().min(1).max(200).optional(),
});
export type ProjectCheck = z.infer<typeof ProjectCheck>;

/** A check's stage: `turn` unless it says otherwise. */
export function gateStage(check: Pick<ProjectCheck, "stage">): GateStage {
  return check.stage ?? "turn";
}

/** What views call a check: its name, else its command. */
export function gateName(check: Pick<ProjectCheck, "name" | "command">): string {
  return check.name ?? check.command;
}

/** The checks that run after a turn, in order. */
export function turnGates(checks: readonly ProjectCheck[]): ProjectCheck[] {
  return checks.filter((c) => gateStage(c) === "turn");
}

/** The checks that run once per head pushed to the pull request, in order. */
export function prGates(checks: readonly ProjectCheck[]): ProjectCheck[] {
  return checks.filter((c) => gateStage(c) === "pr");
}

/** The environment variable that carries a check's base (the branch its work started from). */
export const CHECK_BASE_ENV = "CODEFACTORY_BASE";

/**
 * `.codefactory/project.json` at a repository root (§9). Read by the runner after a worktree
 * is created: `setup` commands run in the new worktree (output streamed as
 * `workspace.setup` events), `devServer` feeds dev-server discovery and `defaultProvider`
 * is reported back to the server. `checks` are read by the server from the project's own
 * folder when a session is created, and frozen on it (`Session.checks`). Unknown keys are
 * ignored.
 */
export const ProjectConfigFile = z.object({
  /** Commands run in order in every new worktree, e.g. `pnpm install`. */
  setup: z.array(z.string().min(1)).default([]),
  /** A bare command string or a full definition. */
  devServer: z.union([z.string().min(1), DevServerConfig]).optional(),
  defaultProvider: ProviderId.optional(),
  /**
   * The project's checks, e.g. `pnpm typecheck` and `pnpm test`: a bare command string or a
   * definition with its own timeout. Sessions that keep going until checks pass run them after
   * each turn.
   */
  checks: z
    .array(z.union([z.string().trim().min(1).max(2000), ProjectCheck]))
    .max(MAX_PROJECT_CHECKS)
    .default([]),
});
export type ProjectConfigFile = z.infer<typeof ProjectConfigFile>;

/** Normalize `devServer` to its object form. */
export function devServerOf(config: ProjectConfigFile): DevServerConfig | undefined {
  const value = config.devServer;
  if (value === undefined) return undefined;
  return typeof value === "string" ? { command: value } : value;
}

/** Normalize `checks` to their object form, in order. */
export function checksOf(config: Pick<ProjectConfigFile, "checks"> | null): ProjectCheck[] {
  return (config?.checks ?? []).map((c) => (typeof c === "string" ? { command: c } : c));
}

/** A check's timeout in milliseconds. */
export function checkTimeoutMs(check: ProjectCheck): number {
  return (check.timeoutSec ?? CHECK_DEFAULT_TIMEOUT_SEC) * 1000;
}
