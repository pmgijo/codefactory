import {
  checksOf,
  type FactoryItem,
  type FactoryLoop,
  GUARD_BREAKER_STOPS,
  type Project,
  type ProjectCheck,
  type Session,
  turnGates,
} from "@codefactory/contracts";
import { readProjectConfig } from "../projects/project-config";
import { isRemoteRunner } from "../runner-port";
import type { GateBaseline } from "../sessions/gate-runs";
import { type FactoryContext, raiseInbox } from "./context";
import type { GuardRead, GuardUnavailable } from "./gate-guard";
import { gateRedText, guardDownText } from "./guard-wording";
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
    projectId: project.id,
    ...guardDownText(project, why.detail),
  });
}

/**
 * One item names the gates that fail on the default branch itself, and records them (with the
 * head they were red at) on the item, so a later reading closes it only when it covers all of
 * them. Gates found red while it is open are added to it; reading other gates changes nothing.
 * A dismissed item that a new red gate brings back names only what is red now.
 */
function raiseGateRed(
  ctx: FactoryContext,
  project: Project,
  red: ProjectCheck[],
  head: string | null,
): void {
  const open = ctx.inbox.find(gateRedInboxId(project.id));
  const named = open?.status === "open" ? (open.redGates?.commands ?? []) : [];
  const commands = [...new Set([...named, ...red.map((g) => g.command)])];
  // The item's own wording names every gate it holds, found now or before, by the project's
  // name for it (a gate no longer in the project's checks keeps its command).
  const known = new Map(checksOf(readProjectConfig(project.path)).map((c) => [c.command, c]));
  const held = commands.map(
    (c) => red.find((g) => g.command === c) ?? known.get(c) ?? { command: c },
  );
  raiseInbox(ctx, {
    id: gateRedInboxId(project.id),
    kind: "gate_guard",
    notify: "failure",
    projectId: project.id,
    redGates: { commands, head },
    ...gateRedText(project, held, head),
  });
}

/** Whether a gate is still among the project's checks, read from its own folder now. */
function gateInChecks(project: Project): (command: string) => boolean {
  const commands = new Set(checksOf(readProjectConfig(project.path)).map((c) => c.command));
  return (command) => commands.has(command);
}

/**
 * Close the "fails on the default branch" item when a reading proves it: every gate it names
 * and that is still in the project's checks was read, and all of them pass. A reading that
 * leaves one out, or finds one red, neither closes nor changes it. A gate that has left the
 * project's checks no longer holds it open. An item raised before it recorded its gates closes
 * on any green reading, as it did.
 */
function settleGateRed(
  ctx: FactoryContext,
  project: Project,
  read: GuardRead,
  stillThere: (command: string) => boolean,
): void {
  const item = ctx.inbox.find(gateRedInboxId(project.id));
  if (item?.status !== "open") return;
  const named = item.redGates?.commands;
  if (!named) {
    // From before the item named its gates: any reading with nothing red closes it.
    const allGreen = read.gates.size > 0 && [...read.gates.values()].every((s) => s === "green");
    if (allGreen) resolveItem(ctx, item.id, "The gates read there pass");
    return;
  }
  const owed = named.filter(stillThere);
  const covered = owed.every((c) => read.gates.has(c));
  const green = owed.every((c) => read.gates.get(c) === "green");
  if (!covered || !green) return;
  resolveItem(
    ctx,
    item.id,
    owed.length === 0
      ? "None of its gates is in the project's checks any more"
      : "The gates read there pass",
  );
}

/**
 * The baseline of a factory builder's failing gates (the checks loop's `baseline`): which fail on
 * the default branch too, and whether that could be read. Null for a factory session that
 * builds no item; a session outside the factory is read by `sessionBaseline`.
 */
export async function builderBaseline(
  ctx: FactoryContext,
  session: Session,
  failing: ProjectCheck[],
): Promise<GateBaseline | null> {
  if (!session.projectId || !ctx.guard) return null;
  if (!isFactorySession(session)) return sessionBaseline(ctx, session, failing);
  if (!ctx.store.itemForSession(session.projectId, session.id)) return null;
  return gatesOnBase(ctx, ctx.projects.get(session.projectId), failing);
}

/**
 * The baseline of a failing gate of a session outside the factory (one a person, the Assistant
 * or an automation started): the same guard, so a gate red on the default branch isn't sent
 * back to the session and doesn't run it to its round cap. A project that isn't on GitHub is
 * read from its own repository (the runner fetches `origin` when it has one, else the local
 * default branch is the head). Where the guard doesn't reach (a project that isn't a git
 * repository, one whose sessions run in Docker, a session on any runner but the home runner,
 * which has its own disk) nothing is read, every failure stays the session's own, and the run
 * says the default branch couldn't be checked.
 */
async function sessionBaseline(
  ctx: FactoryContext,
  session: Session,
  failing: ProjectCheck[],
): Promise<GateBaseline | null> {
  if (!session.projectId || session.role !== "agent") return null;
  const project = ctx.projects.get(session.projectId);
  // Where the guard doesn't reach, nothing is read, no item is raised, and the failure is the
  // session's own as before: but the run says the default branch couldn't be checked, so the
  // item of a session that stops on it can say so (`checks-stopped.ts`).
  if (!guardReaches(ctx, session, project)) return { onBase: [], unguarded: true };
  // A project that isn't on GitHub is read from its own repository: the runner fetches, and
  // the head of the default branch is the one it reads (`GateGuard.readLocal`).
  return gatesOnBase(ctx, project, failing);
}

/**
 * Whether the guard can read the default branch for a session: not in a Docker project, not on
 * a runner with a disk of its own, and not in a project that isn't a git repository.
 */
function guardReaches(ctx: FactoryContext, session: Session, project: Project): boolean {
  if (project.execution?.backend === "docker") return false;
  if (isRemoteRunner(ctx.runnerOf(session.id))) return false;
  return project.kind === "github" || project.isGitRepo;
}

/**
 * Nothing reads the default branch on a timer, in any mode: only a failing gate of a session or
 * a builder, a pull request's gates, and the guard's probe do. So the item for a gate that
 * fails there (`gateRedInboxId`) would stay open after the branch is fixed. A gate run that
 * passes looks again while that item is open: the gates the item names, those still among the
 * project's checks (not the run's own, which may be others), are read on the head the default
 * branch is at now, which costs nothing for a head already read. The item closes when all of
 * them pass.
 */
export async function recheckGateRed(ctx: FactoryContext, session: Session): Promise<void> {
  if (!ctx.guard || !session.projectId || session.role !== "agent") return;
  const project = ctx.projects.get(session.projectId);
  const item = ctx.inbox.find(gateRedInboxId(project.id));
  if (item?.status !== "open") return;
  if (!guardReaches(ctx, session, project)) return;
  const checks = checksOf(readProjectConfig(project.path));
  // An item from before it named its gates is read through the project's gates, as it was.
  const named = item.redGates?.commands;
  const gates = named
    ? checks.filter((c) => named.includes(c.command))
    : turnGates(session.checks?.commands ?? []);
  if (gates.length > 0) {
    await gatesOnBase(ctx, project, gates);
  } else if (named) {
    // None of its gates is in the project's checks any more: nothing holds it open.
    resolveItem(ctx, item.id, "None of its gates is in the project's checks any more");
  }
}

/**
 * Which of a project's failing gates fail on the default branch too, and whether that could be
 * read, with the guard's two inbox items kept in step. For a builder's turn gates
 * (`builderBaseline`) and for the gates on a pull request (`pr-gate-runs.ts`). Without a guard
 * every failure is the work's own.
 */
export async function gatesOnBase(
  ctx: FactoryContext,
  project: Project,
  failing: ProjectCheck[],
): Promise<GateBaseline> {
  if (!ctx.guard) return { onBase: [], unguarded: false };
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
  // Reading some gates closes the item only if they are every gate it names (and they pass).
  else if (!unread) settleGateRed(ctx, project, read, gateInChecks(project));
  // A branch that keeps moving isn't a guard that can't run: nobody is told, and it isn't closed.
  const moved = read.unavailable?.kind === "moved";
  if (read.unavailable && unread && !moved) {
    raiseGuardDown(ctx, project, read.unavailable);
    noteDown(ctx, project.id, read.head, read.unavailable);
  } else if (!read.unavailable) {
    resolveItem(ctx, guardDownInboxId(project.id), "The guard works");
  }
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

/** How long to wait before each probe of a guard that is down: 5, 15, then 60 minutes. */
export const GUARD_PROBE_BACKOFF_MS = [5 * 60_000, 15 * 60_000, 60 * 60_000] as const;

/** The wait before the second probe: the first step of the backoff. */
export const GUARD_PROBE_MS = GUARD_PROBE_BACKOFF_MS[0];

/** What the last probe of a project's guard found (in memory: a restart probes afresh). */
interface ProbeState {
  /** When it ran. */
  at: number;
  /** The default branch's head it ran on; null when that couldn't be read. */
  head: string | null;
  /** Probes in a row that found the guard down. */
  failures: number;
  /**
   * The cause can go away without a new commit, so it is tried again on the same head: setup
   * failed in the guard's worktree (disk space, a registry), or the checkout's config listed no
   * gate to probe with.
   */
  retry: boolean;
}

/** Each factory's probes, by project. Kept per factory, so two of them never share a backoff. */
const probesByFactory = new WeakMap<FactoryContext, Map<string, ProbeState>>();

function probesOf(ctx: FactoryContext): Map<string, ProbeState> {
  let probes = probesByFactory.get(ctx);
  if (!probes) {
    probes = new Map();
    probesByFactory.set(ctx, probes);
  }
  return probes;
}

/** Whether a cause can go away with no new commit on the default branch. */
function fixableInPlace(why: GuardUnavailable): boolean {
  // A branch that moved under the read has a new head to read next time anyway.
  return why.kind === "setup_failed" || why.kind === "moved";
}

/**
 * A builder's read just found the guard down: that is the first failure, and the backoff counts
 * from it, so the loop doesn't run the same failing setup again on its very next tick.
 */
function noteDown(
  ctx: FactoryContext,
  projectId: string,
  head: string | null,
  why: GuardUnavailable,
): void {
  const probes = probesOf(ctx);
  if (probes.has(projectId)) return;
  probes.set(projectId, {
    at: ctx.now().getTime(),
    head,
    failures: 1,
    retry: fixableInPlace(why),
  });
}

/** How long after `failures` failed probes the next one may run. */
export function probeDelayMs(failures: number): number {
  const steps = GUARD_PROBE_BACKOFF_MS;
  return steps[Math.min(Math.max(failures - 1, 0), steps.length - 1)] ?? 0;
}

/**
 * Whether the guard is worth trying again now. Only when something could have changed: the
 * default branch has a new head, or the last cause was one a person can fix with no commit to
 * show for it (`retry`: a failed setup, above all). Either way not before the backoff is over,
 * so a guard that stays down is tried less and less often.
 */
export function probeDue(last: ProbeState | undefined, head: string | null, now: number): boolean {
  if (!last) return true;
  if (now - last.at < probeDelayMs(last.failures)) return false;
  return last.retry || head !== last.head;
}

/** The gate to probe with: one that names a CI check when there is one, which runs nothing. */
function probeGate(project: Project): ProjectCheck | undefined {
  const gates = turnGates(checksOf(readProjectConfig(project.path)));
  return gates.find((g) => g.ciCheck) ?? gates[0];
}

/**
 * While the guard is known not to work, find out when it does again: with the breaker tripped no
 * build runs, so nothing else would. One gate is enough to tell, and reading it costs no agent
 * turn. A working guard closes its inbox item.
 */
async function probeGuard(ctx: FactoryContext, project: Project): Promise<void> {
  if (!ctx.guard || project.execution?.backend === "docker") return;
  const now = ctx.now().getTime();
  const probes = probesOf(ctx);
  const last = probes.get(project.id);
  // Not even the default branch is read before the backoff is over.
  if (last && now - last.at < probeDelayMs(last.failures)) return;
  const head = (await ctx.mainCi.head(ctx.github, project.id))?.sha ?? null;
  if (!probeDue(last, head, now)) return;
  const failures = (last?.failures ?? 0) + 1;
  const gate = probeGate(project);
  // No turn gates left in the project: there is nothing for the guard to check. The probe still
  // counts, so a build that stops this way right after isn't answered by another probe at once.
  if (!gate) {
    probes.set(project.id, { at: now, head, failures, retry: true });
    resolveItem(ctx, guardDownInboxId(project.id), "The project has no turn gates");
    return;
  }
  const read = await ctx.guard.read(project, [gate]);
  if (!read.unavailable) {
    probes.delete(project.id);
    resolveItem(ctx, guardDownInboxId(project.id), "The guard works");
    return;
  }
  probes.set(project.id, {
    at: now,
    head: read.head ?? head,
    failures,
    retry: fixableInPlace(read.unavailable),
  });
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
  } else {
    // Not down (it works, or a person cleared the item): a later outage backs off from the start.
    probesOf(ctx).delete(project.id);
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
