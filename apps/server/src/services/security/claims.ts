import {
  type AutomationRun,
  type FactoryItem,
  findingKey,
  type GitHubPrRef,
  isActiveSession,
  SECURITY_CLAIM_DAYS,
  type SecurityClaimState,
  type SecurityFindingClaim,
  type SecurityFindingRef,
  type SecurityResetResponse,
  type Session,
} from "@codefactory/contracts";
import type { Db } from "../../db/client";
import type { EventStore } from "../../events/store";
import { RunStore } from "../automations/runs";
import { HOLDING, RECENT } from "../factory/intake-security";
import { FactoryStore } from "../factory/store";
import type { SessionRepo } from "../sessions/repo";

const DAY_MS = 86_400_000;

/** What `findingClaims` reads: the factory's batches, automation runs and fix sessions. */
export interface ClaimSources {
  factoryItems: (projectId: string) => FactoryItem[];
  runs: (projectId: string, since: string) => AutomationRun[];
  fixSessions: (projectId: string) => Array<{ session: Session; findings: SecurityFindingRef[] }>;
  session: (id: string) => Session | undefined;
}

/** A PR link's state as a claim state; null when there's no PR to go by. */
function prState(pr: GitHubPrRef | null | undefined): SecurityClaimState | null {
  if (!pr) return null;
  if (pr.state === "merged") return "merged";
  if (pr.state === "open" || pr.state === "draft") return "pr_open";
  return null;
}

const recent = (at: string | null | undefined, since: number) => !(Date.parse(at ?? "") < since);

/**
 * A factory batch's claim, as `claimedFindings` holds it, or null once it lets go. A rejected batch
 * (declined, dismissed, or freed by the Security tab's Reset) lets go at once.
 */
function factoryClaim(item: FactoryItem, since: number) {
  const holding = HOLDING.includes(item.stage);
  const done = RECENT.includes(item.stage) && recent(item.finishedAt ?? item.updatedAt, since);
  if (!holding && !done) return null;
  const state: SecurityClaimState =
    item.stage === "merged"
      ? "merged"
      : item.stage === "failed"
        ? "failed"
        : (prState(item.pr) ?? "working");
  return { state, sessionId: item.builderSessionId ?? null, pr: item.pr ?? null };
}

/**
 * An automation run's claim from its session, or null once it lets go: its pull request is open
 * or merged, or its session is still at work (or not started yet). A run whose session ended,
 * stopped or was archived without a pull request holds nothing.
 */
function runState(run: AutomationRun, session: Session | undefined): SecurityClaimState | null {
  const fromPr = prState(session?.pr);
  if (fromPr) return fromPr;
  if (run.status === "completed") return null;
  if (!run.sessionId) return "working";
  return session && !session.archivedAt && isActiveSession(session) ? "working" : null;
}

/** A session's claim from its status and PR, or null once it lets go (archived, or too old). */
function sessionState(session: Session, since: number): SecurityClaimState | null {
  const fromPr = prState(session.pr);
  if (fromPr === "merged") return recent(session.updatedAt, since) ? "merged" : null;
  if (session.archivedAt) return null;
  if (fromPr) return fromPr;
  if (session.status === "failed") return recent(session.updatedAt, since) ? "failed" : null;
  return "working";
}

/**
 * Every finding a fix holds in a project, newest first (`docs/security-issues.md`), from one
 * place for everyone who takes findings: the factory's findings intake, the "Fix security issues"
 * automations, and the Security tab's tags. A factory batch holds its findings while in flight and
 * for `SECURITY_CLAIM_DAYS` after it merged or failed; an automation run while its session is at
 * work or its PR is open, and for that window once its PR merged; a "Fix with a session" session
 * until it's archived, or for that window once its PR merged or it failed. A rejected batch, a
 * failed or cancelled run, a run whose session ended without a PR and an archived session without
 * a merged PR let theirs go.
 */
export function findingClaims(
  src: ClaimSources,
  projectId: string,
  now: Date,
): SecurityFindingClaim[] {
  const since = now.getTime() - SECURITY_CLAIM_DAYS * DAY_MS;
  const out: SecurityFindingClaim[] = [];
  const add = (
    findings: readonly SecurityFindingRef[],
    claim: Omit<SecurityFindingClaim, "source" | "id">,
  ) => {
    for (const f of findings) out.push({ source: f.source, id: f.id, ...claim });
  };
  for (const item of src.factoryItems(projectId)) {
    if (item.findings.length === 0) continue;
    const c = factoryClaim(item, since);
    if (!c) continue;
    const claim = {
      holder: "factory" as const,
      holderId: item.id,
      title: item.title,
      at: item.updatedAt,
      ...c,
    };
    // A finding its builder left on purpose shows as `left` (`findings-history.ts`).
    const left = new Set(
      (item.findingResults ?? []).filter((r) => r.outcome === "left").map((r) => findingKey(r)),
    );
    add(
      item.findings.filter((f) => !left.has(findingKey(f))),
      claim,
    );
    add(
      item.findings.filter((f) => left.has(findingKey(f))),
      { ...claim, state: "left" },
    );
  }
  for (const run of src.runs(projectId, new Date(since).toISOString())) {
    const session = run.sessionId ? src.session(run.sessionId) : undefined;
    const state = runState(run, session);
    if (!state) continue;
    add(run.findings ?? [], {
      holder: "automation",
      holderId: run.id,
      sessionId: run.sessionId,
      title: session?.title ?? session?.purpose ?? "Fix security issues",
      pr: session?.pr ?? null,
      state,
      at: run.finishedAt ?? run.startedAt,
    });
  }
  for (const { session, findings } of src.fixSessions(projectId)) {
    const state = sessionState(session, since);
    if (!state) continue;
    add(findings, {
      holder: "session",
      holderId: session.id,
      sessionId: session.id,
      title: session.title ?? session.purpose,
      pr: session.pr,
      state,
      at: session.updatedAt,
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** The `source:id` keys the claims hold, optionally leaving one holder's out. */
export function claimedKeys(
  claims: readonly SecurityFindingClaim[],
  except?: SecurityFindingClaim["holder"],
): Set<string> {
  return new Set(claims.filter((c) => c.holder !== except).map((c) => findingKey(c)));
}

/** `findingClaims` over the database: reads its own views of the factory and automation stores. */
export class FindingClaims {
  private readonly factory: FactoryStore;
  private readonly runs: RunStore;

  constructor(
    private readonly deps: { db: Db; store: EventStore; repo: SessionRepo; now?: () => Date },
  ) {
    this.factory = new FactoryStore(deps.db, deps.store);
    this.runs = new RunStore(deps.db, deps.store);
  }

  /**
   * The Security tab's Reset outside the factory (`decisions.releaseFindings` frees the batches):
   * automation runs and "Fix with a session" sessions with no open pull request and no session at
   * work let go of their findings, merged ones included, so they can be fixed again.
   */
  release(projectId: string): SecurityResetResponse {
    const now = this.deps.now?.() ?? new Date();
    const since = now.getTime() - SECURITY_CLAIM_DAYS * DAY_MS;
    const session = (id: string) => this.deps.repo.find(id)?.session;
    let batches = 0;
    let findings = 0;
    for (const run of this.runs.findingRuns(projectId, new Date(since).toISOString())) {
      const state = runState(run, run.sessionId ? session(run.sessionId) : undefined);
      if (state === null || state === "working" || state === "pr_open") continue;
      this.runs.save({ ...run, findings: null });
      batches += 1;
      findings += run.findings?.length ?? 0;
    }
    for (const fix of this.deps.repo.securityFixSessions(projectId)) {
      // Only one that still holds its findings, and isn't open or at work.
      if (sessionState(fix.session, since) === null) continue;
      const open = prState(fix.session.pr) === "pr_open";
      const atWork = !fix.session.archivedAt && isActiveSession(fix.session);
      if (open || atWork) continue;
      const meta = this.deps.repo.find(fix.session.id)?.startMeta;
      if (!meta) continue;
      this.deps.repo.setStartMeta(fix.session.id, () => ({ ...meta, securityFindings: [] }));
      batches += 1;
      findings += fix.findings.length;
    }
    return { batches, findings };
  }

  list(projectId: string): SecurityFindingClaim[] {
    return findingClaims(
      {
        factoryItems: (id) => this.factory.items(id),
        runs: (id, since) => this.runs.findingRuns(id, since),
        fixSessions: (id) => this.deps.repo.securityFixSessions(id),
        session: (id) => this.deps.repo.find(id)?.session,
      },
      projectId,
      this.deps.now?.() ?? new Date(),
    );
  }
}
