import {
  checksOf,
  type FactoryItem,
  type FactoryLoop,
  GUARD_BREAKER_STOPS,
  gateName,
  type Project,
  type ProjectCheck,
  type Session,
  turnGates,
} from "@codefactory/contracts";
import { readProjectConfig } from "../projects/project-config";
import type { GateBaseline } from "../sessions/gate-runs";
import { type FactoryContext, raiseInbox } from "./context";
import type { GuardUnavailable } from "./gate-guard";
import { failItem } from "./outcomes";
import { isFactorySession } from "./starter";
import { cappedReason } from "./turn-gates";

/**
 * What the factory does with the default-branch guard's answers (§10.1): the baseline of a
 * builder's failing gates, the two inbox items (a gate red on the default branch; a guard that
 * can't run), and the breaker that keeps an unreadable default branch from burning rounds.
 */

/** The inbox item for gates that fail on the default branch itself. */
export const gateRedInboxId = (projectId: string) => `inbox:factory-gate-red:${projectId}`;
/** The inbox item for a guard that can't run. Clearing it lets builds start again. */
export const guardDownInboxId = (projectId: string) => `inbox:factory-gate-guard:${projectId}`;

/** Marks an item that stopped at the cap while the guard couldn't run. */
export const UNGUARDED_STOP = "gates_unguarded";

const SANDBOXED: GuardUnavailable = {
  kind: "sandboxed",
  detail:
    "this project's sessions run in a sandbox, and the default branch is only checked for sessions on this computer",
};

function resolveItem(ctx: FactoryContext, id: string, why: string): void {
  const item = ctx.inbox.find(id);
  if (item?.status === "open") ctx.inbox.close(item, "resolved", { reason: why });
}

/**
 * Say why the guard can't run, once. A person who dismissed the item isn't asked again by a
 * later read; only another build stopping this way raises it anew (`force`).
 */
function raiseGuardDown(
  ctx: FactoryContext,
  project: Project,
  why: GuardUnavailable,
  force = false,
): void {
  const id = guardDownInboxId(project.id);
  const existing = ctx.inbox.find(id);
  if (existing?.status === "open") return;
  if (existing?.status === "dismissed" && !force) return;
  raiseInbox(ctx, {
    id,
    kind: "gate_guard",
    notify: "failure",
    priority: "high",
    projectId: project.id,
    title: `Gates can't be checked on the default branch (${project.name})`,
    body: `CodeFactory couldn't check ${project.name}'s gates on the default branch: ${why.detail}. Until it can, a gate that already fails there is sent to builders as if it were theirs. After ${GUARD_BREAKER_STOPS} builds in a row stop on their gates this way, no new build starts. Fix the cause, or dismiss this to let builds start again.`,
  });
}

/** One item names the gates that fail on the default branch itself. */
function raiseGateRed(
  ctx: FactoryContext,
  project: Project,
  red: ProjectCheck[],
  head: string | null,
): void {
  const one = red.length === 1;
  const names = red.map((g) => `\`${gateName(g)}\``).join(", ");
  raiseInbox(ctx, {
    id: gateRedInboxId(project.id),
    kind: "gate_guard",
    notify: "failure",
    projectId: project.id,
    title: `${one ? "A gate fails" : "Gates fail"} on the default branch (${project.name})`,
    body: `${names} ${one ? "fails" : "fail"} on the default branch itself (${head?.slice(0, 7) ?? "its head"}), so ${one ? "it isn't" : "they aren't"} sent to builders and ${one ? "fails" : "fail"} no work. Fix ${one ? "it" : "them"} there; this closes once ${one ? "it passes" : "they pass"}.`,
  });
}

/**
 * The baseline of a factory builder's failing gates (the checks loop's `baseline`): which fail on
 * the default branch too, and whether that could be read. Null for any other session.
 */
export async function builderBaseline(
  ctx: FactoryContext,
  session: Session,
  failing: ProjectCheck[],
): Promise<GateBaseline | null> {
  if (!session.projectId || !isFactorySession(session) || !ctx.guard) return null;
  if (!ctx.store.itemForSession(session.projectId, session.id)) return null;
  const project = ctx.projects.get(session.projectId);
  if (project.execution?.backend === "docker") {
    raiseGuardDown(ctx, project, SANDBOXED);
    return { onBase: [], unguarded: true };
  }
  let read = await ctx.guard.read(project, failing);
  // The default branch moved while it was read: nothing is wrong, so ask once more, which reads
  // its new head (and finds there what the first try already read).
  if (read.unavailable?.kind === "moved") read = await ctx.guard.read(project, failing);
  const red = failing.filter((g) => read.gates.get(g.command) === "red");
  const unread = failing.some((g) => !read.gates.has(g.command));
  if (red.length > 0) raiseGateRed(ctx, project, red, read.head);
  else if (!unread) resolveItem(ctx, gateRedInboxId(project.id), "The gates read there pass");
  // A branch that keeps moving isn't a guard that can't run: nobody is told, and it isn't closed.
  const moved = read.unavailable?.kind === "moved";
  if (read.unavailable && unread && !moved) raiseGuardDown(ctx, project, read.unavailable);
  else if (!read.unavailable) resolveItem(ctx, guardDownInboxId(project.id), "The guard works");
  return { onBase: red.map((g) => g.command), unguarded: unread };
}

/**
 * A builder's gates still fail at the round cap. Read with the guard, that is the work's own
 * failure: it stops for Retry and counts toward the pause. Read without it, the failure may be
 * the default branch's: it stops as an infrastructure failure, and counts toward the breaker.
 */
export function stopAtCap(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
  item: FactoryItem,
  builder: Session,
): FactoryLoop {
  const reason = cappedReason(builder);
  if (!builder.checks?.lastRun?.unguarded) {
    // A guarded stop ends a run of unguarded ones.
    return { ...failItem(ctx, loop, item, reason), guardStops: 0 };
  }
  const at = ctx.now().toISOString();
  const marked = ctx.store.updateItem(item.id, (i) => ({
    ...i,
    nudges: { ...i.nudges, [UNGUARDED_STOP]: at },
  }));
  const next = failItem(
    ctx,
    loop,
    marked,
    `${reason}. The default branch couldn't be checked, so this may not be the work's own failure`,
    { kind: "infrastructure" },
  );
  // Another build stopped this way: said again, also to a person who dismissed it before.
  const why = { kind: "runner" as const, detail: "see the reason on the work that stopped" };
  raiseGuardDown(ctx, project, why, true);
  return { ...next, guardStops: loop.guardStops + 1 };
}

/** Whether the guard's inbox item is open: the guard is known not to work. */
export function guardDown(ctx: FactoryContext, projectId: string): boolean {
  return ctx.inbox.find(guardDownInboxId(projectId))?.status === "open";
}

/**
 * The breaker: enough builds in a row stopped unguarded, and nobody has cleared the item. While
 * it holds, the project starts no new builds.
 */
export function guardBroken(ctx: FactoryContext, loop: FactoryLoop): boolean {
  return loop.guardStops >= GUARD_BREAKER_STOPS && guardDown(ctx, loop.projectId);
}

/** How often the loop tries the guard again while its inbox item is open. */
export const GUARD_PROBE_MS = 5 * 60_000;

/** When each project's guard was last probed (in memory: a restart probes at once). */
const probedAt = new Map<string, number>();

/**
 * While the guard is known not to work, try it again every few minutes: with the breaker
 * tripped no build runs, so nothing else would ever find it working. One gate is enough to
 * tell, and reading it costs no agent turn. A working guard closes its inbox item.
 */
async function probeGuard(ctx: FactoryContext, project: Project): Promise<void> {
  if (!ctx.guard || project.execution?.backend === "docker") return;
  const now = ctx.now().getTime();
  if (now - (probedAt.get(project.id) ?? 0) < GUARD_PROBE_MS) return;
  probedAt.set(project.id, now);
  const gate = turnGates(checksOf(readProjectConfig(project.path)))[0];
  // No turn gates left in the project: there is nothing for the guard to check.
  if (!gate) {
    resolveItem(ctx, guardDownInboxId(project.id), "The project has no turn gates");
    return;
  }
  const read = await ctx.guard.read(project, [gate]);
  if (!read.unavailable) resolveItem(ctx, guardDownInboxId(project.id), "The guard works");
}

/**
 * Once the guard works again, or a person cleared its item, the count of unguarded stops starts
 * over and builds start again.
 */
export async function settleGuard(
  ctx: FactoryContext,
  project: Project,
  loop: FactoryLoop,
): Promise<FactoryLoop> {
  if (guardDown(ctx, project.id)) {
    await probeGuard(ctx, project).catch((error: unknown) =>
      ctx.log?.(`factory: gate guard probe: ${(error as Error).message}`),
    );
  }
  if (loop.guardStops === 0 || guardDown(ctx, project.id)) return loop;
  return { ...loop, guardStops: 0 };
}

/**
 * Work that stopped unguarded waits while the guard is known not to work, so its recovery
 * doesn't spend more rounds blind.
 */
export function waitsForGuard(ctx: FactoryContext, item: FactoryItem): boolean {
  return Boolean(item.nudges[UNGUARDED_STOP]) && guardDown(ctx, item.projectId);
}

/** The note on a queued item while the breaker holds. */
export const GUARD_BROKEN_NOTE =
  "Waiting: the gates can't be checked on the default branch (see the inbox)";
