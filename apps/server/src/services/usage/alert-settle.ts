import type { AlertSpec } from "./alerts";

/**
 * Usage alerts settle on their own (§11.1): a rate-limit or budget alert stays open only while
 * what it warns about still holds. Its id says what that is (`rateLimitAlerts`, `budgetAlerts`,
 * `providerBudgetAlerts`), so this reads the id and never guesses from the title.
 */

/** What the usage alerts stand on now. */
export interface UsageAlertState {
  now: number;
  /** The alerts that apply now (already raised or about to be). */
  current: readonly AlertSpec[];
  /** Each budget's current period start, by budget id (a budget not here was removed). */
  budgetPeriods: ReadonlyMap<string, string>;
  /** Each provider budget's current period start, by budget id. */
  providerBudgetPeriods: ReadonlyMap<string, string>;
}

/** An open usage alert to settle, with the short note on why. */
export interface UsageSettlement {
  id: string;
  note: string;
}

type Parsed =
  | { kind: "limit"; family: string; window: string; resetsAt: string | null; level: string }
  | {
      kind: "budget" | "provider-budget";
      family: string;
      budget: string;
      period: string;
      level: string;
    };

const LIMIT = /^inbox:usage:limit:([^:]+):([^:]+):(.+):(limited|warning)$/;
const BUDGET =
  /^inbox:usage:(budget|provider-budget):([^:]+):(\d{4}-\d{2}-\d{2}):(warning|exceeded)$/;

/** What a usage alert's id says, or null for any other id. Pure. */
export function parseUsageAlertId(id: string): Parsed | null {
  const limit = LIMIT.exec(id);
  if (limit) {
    const [, provider, windowId, resetsAt, level] = limit as unknown as string[];
    return {
      kind: "limit",
      family: `limit:${provider}:${windowId}:${resetsAt}`,
      window: `${provider}:${windowId}`,
      resetsAt: resetsAt === "unknown" ? null : (resetsAt as string),
      level: level as string,
    };
  }
  const budget = BUDGET.exec(id);
  if (budget) {
    const [, kind, budgetId, period, level] = budget as unknown as string[];
    return {
      kind: kind as "budget" | "provider-budget",
      family: `${kind}:${budgetId}:${period}`,
      budget: budgetId as string,
      period: period as string,
      level: level as string,
    };
  }
  return null;
}

/**
 * The open usage alerts among `openIds` that no longer hold, and why. Pure.
 * - A rate-limit alert settles once its window's reset time has passed, or once an alert of the
 *   same provider window with a later reset exists (a new window started).
 * - A budget alert settles once its budget is removed or its period is over.
 * - Either settles when the same window or budget period now has an alert at another level
 *   (a warning that became "limit reached" or "exceeded": the newer alert says it).
 */
export function usageSettlements(
  openIds: readonly string[],
  state: UsageAlertState,
): UsageSettlement[] {
  const current = state.current.flatMap((s) => {
    const p = parseUsageAlertId(s.id);
    return p ? [{ id: s.id, p }] : [];
  });
  const known = [
    ...current,
    ...openIds.flatMap((id) => {
      const p = parseUsageAlertId(id);
      return p ? [{ id, p }] : [];
    }),
  ];
  const out: UsageSettlement[] = [];
  for (const id of openIds) {
    const p = parseUsageAlertId(id);
    if (!p) continue;
    const note = why(id, p, state, current, known);
    if (note) out.push({ id, note });
  }
  return out;
}

function why(
  id: string,
  p: Parsed,
  state: UsageAlertState,
  current: readonly { id: string; p: Parsed }[],
  known: readonly { id: string; p: Parsed }[],
): string | null {
  if (p.kind === "limit") {
    if (p.resetsAt && Date.parse(p.resetsAt) <= state.now) return "The window reset";
    const later = known.some(
      (k) =>
        k.p.kind === "limit" &&
        k.p.window === p.window &&
        k.p.resetsAt !== null &&
        p.resetsAt !== null &&
        k.p.resetsAt > p.resetsAt,
    );
    if (later) return "A new window started";
  } else {
    const periods = p.kind === "budget" ? state.budgetPeriods : state.providerBudgetPeriods;
    const period = periods.get(p.budget);
    if (period === undefined) return "The budget was removed";
    if (period !== p.period) return "A new budget period started";
  }
  const replaced = current.some((c) => c.id !== id && c.p.family === p.family);
  return replaced ? "A newer alert replaced it" : null;
}
