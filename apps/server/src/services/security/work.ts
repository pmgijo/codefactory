import {
  type AutomationRun,
  type FactoryItem,
  findingKey,
  isActiveSession,
  SECURITY_CLAIM_DAYS,
  type SecurityFindingWork,
  type SecurityReport,
  SecuritySource,
  type SecurityWorkState,
  type Session,
} from "@codefactory/contracts";
import { findingsLeftOut, type LeftOutWhy } from "../factory/findings-history";
import type { SecurityFixRecord } from "./store";

/**
 * Which findings of a project's report agents work on, or did (`SecurityFindingWork`), for the
 * Security tab: the Automated Workflow's batches (with what became of each finding), sessions
 * started from the tab's Fix button, and security automations' runs.
 */

export interface SecurityWorkSources {
  /** The project's factory items. */
  items: readonly FactoryItem[];
  /** Active automation runs (any project). */
  runs: readonly AutomationRun[];
  /** The project's Fix-button sessions of the last `SECURITY_CLAIM_DAYS`. */
  fixes: readonly SecurityFixRecord[];
  session: (id: string) => Session | undefined;
}

const FROM_HISTORY: Record<LeftOutWhy, SecurityWorkState> = {
  in_flight: "fixing",
  settling: "waiting_scan",
  left: "left",
  rejected: "rejected",
  tried: "needs_person",
};

/** Since when a Fix-button session counts as working on its findings. */
export function fixesSince(now: Date): string {
  return new Date(now.getTime() - SECURITY_CLAIM_DAYS * 86_400_000).toISOString();
}

export function securityWork(
  projectId: string,
  report: SecurityReport,
  from: SecurityWorkSources,
  now: Date,
): SecurityFindingWork[] {
  const open = report.sources.flatMap((s) => s.findings);
  const openKeys = new Set(open.map(findingKey));
  const work = new Map<string, SecurityFindingWork>();
  const put = (w: SecurityFindingWork) => {
    const key = findingKey(w);
    // A batch at work wins over everything; a fix session over the history.
    if (!openKeys.has(key) || work.get(key)?.state === "fixing") return;
    if (w.state !== "fixing" && w.state !== "fix_session" && work.has(key)) return;
    work.set(key, w);
  };
  const batches = from.items.filter((i) => SecuritySource.safeParse(i.source).success);
  const history = findingsLeftOut(batches, open, now);
  for (const [key, why] of history.keys) {
    const at = history.by.get(key);
    const [source, ...rest] = key.split(":");
    const parsed = SecuritySource.safeParse(source);
    if (!at || !parsed.success) continue;
    const state = why === "settling" && at.item.stage === "failed" ? "failed" : FROM_HISTORY[why];
    put({
      source: parsed.data,
      id: rest.join(":"),
      state,
      itemId: at.item.id,
      sessionId: at.item.builderSessionId,
      title: at.item.title.slice(0, 200),
      reason: at.reason,
    });
  }
  for (const w of sessionClaims(projectId, from)) put(w);
  return [...work.values()];
}

/**
 * The findings that sessions work on: security automations' active runs, and sessions started
 * from the tab's Fix button while they are kept (working, or with their pull request open). The
 * Automated Workflow leaves these out of its batches, so two agents never fix the same finding.
 */
export function sessionClaims(
  projectId: string,
  from: Pick<SecurityWorkSources, "runs" | "fixes" | "session">,
): SecurityFindingWork[] {
  const out: SecurityFindingWork[] = [];
  const add = (sessionId: string, findings: AutomationRun["findings"], title: string) => {
    for (const f of findings ?? []) {
      out.push({
        source: f.source,
        id: f.id,
        state: "fix_session",
        itemId: null,
        sessionId,
        title: title.slice(0, 200),
        reason: null,
      });
    }
  };
  for (const run of from.runs) {
    if (run.projectId === projectId && run.sessionId && run.findings?.length) {
      add(run.sessionId, run.findings, run.purpose);
    }
  }
  for (const fix of from.fixes) {
    const s = from.session(fix.sessionId);
    if (!s || s.archivedAt || !(isActiveSession(s) || s.pr?.state === "open")) continue;
    add(fix.sessionId, fix.findings, s.title ?? "Fix session");
  }
  return out;
}
