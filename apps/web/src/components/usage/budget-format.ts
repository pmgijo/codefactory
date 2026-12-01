import type {
  BudgetUnit,
  ProviderBudgetPeriod,
  ProviderBudgetStatus,
} from "@codefactory/contracts";
import { tokens } from "./format";

/** Labels and number formats for per-provider budgets (§12.6). */

export const UNIT_LABEL: Record<BudgetUnit, string> = {
  usd: "US dollars (API-equivalent)",
  tokens: "Tokens (input + output)",
  requests: "Requests (one per turn)",
  credits: "Credits (requests × model multiplier)",
};

/** How credits are counted, for help text and the top bar's tooltip. */
export const CREDITS_RULE =
  "One request per turn CodeFactory starts (a user or agent prompt, not each tool call), times the model's multiplier. A model without a multiplier counts 1. Compare it with your company's usage page.";

/** What each unit counts, for help text. */
export const UNIT_HELP: Record<BudgetUnit, string> = {
  usd: "The recorded cost: reported by the provider, else priced from list prices. API-equivalent, not your bill.",
  tokens: "Uncached input plus output tokens as recorded. Cache reads and writes are not counted.",
  requests:
    "One per turn CodeFactory starts (a user or agent prompt), whether or not it reported usage. Tool calls inside a turn don't count.",
  credits: CREDITS_RULE,
};

export const PERIOD_SHORT: Record<ProviderBudgetPeriod, string> = { weekly: "wk", monthly: "mo" };
export const PERIOD_LABEL: Record<ProviderBudgetPeriod, string> = {
  weekly: "Per week (Monday to Sunday)",
  monthly: "Per calendar month",
};

/** Compact figure for the top bar: "$212", "$8.40", "48k", "1.2M". */
export function compactAmount(n: number, unit: BudgetUnit): string {
  if (unit !== "usd") return tokens(n);
  if (n >= 1000) return `$${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  if (n >= 100) return `$${Math.round(n)}`;
  return `$${n.toFixed(2)}`;
}

/** Exact figure with its unit: "$212.40", "48,210 tokens", "310 requests". */
export function exactAmount(n: number, unit: BudgetUnit): string {
  if (unit === "usd") {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
  }
  const count = n.toLocaleString("en-US", { maximumFractionDigits: unit === "credits" ? 2 : 0 });
  return `${count} ${unit}`;
}

/** "Mon 30 Nov – Sun 6 Dec" for a period's first and last local day. */
export function periodDates(start: string, end: string): string {
  const fmt = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  return `${fmt(start)} – ${fmt(end)}`;
}

/** Budgets the top bar shows: enabled ones, largest share first. */
export function shownBudgets(statuses: ProviderBudgetStatus[]): ProviderBudgetStatus[] {
  return statuses.filter((s) => s.budget.enabled).sort((a, b) => b.percent - a.percent);
}

export const STATE_BAR: Record<ProviderBudgetStatus["state"], string> = {
  ok: "bg-status-done",
  warning: "bg-status-waiting",
  exceeded: "bg-status-failed",
};

export const STATE_TEXT: Record<ProviderBudgetStatus["state"], string> = {
  ok: "On track",
  warning: "Near the limit",
  exceeded: "Over the limit",
};
