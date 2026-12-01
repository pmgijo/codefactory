import { z } from "zod";
import { Id, ProviderId } from "./common";

/**
 * Per-provider budgets (§12.6): an allowance a company gives for one provider, such as
 * "US$360 a week of Claude" or "150,000 credits a month of Copilot". Kept apart from
 * `UsageBudget` (project-scoped USD alerts that factory limits share) because these have a
 * unit of their own and a weekly period, and are about one provider rather than a project.
 */

/**
 * What a provider budget counts, always from the usage ledger (one row per turn):
 * - `usd`: the recorded cost, the provider's reported USD figure or else the tokens priced
 *   from the price table. API-equivalent: what the work would cost on API credits, not a bill.
 * - `tokens`: uncached input plus output tokens as recorded. Cache reads and cache writes are
 *   not counted (reasoning tokens are already part of output).
 * - `requests`: one per turn CodeFactory records. A turn can make several model calls inside
 *   the agent; those are not visible, so a turn counts once.
 */
export const BudgetUnit = z.enum(["usd", "tokens", "requests"]);
export type BudgetUnit = z.infer<typeof BudgetUnit>;

/**
 * A provider budget's period, in the usage timezone (the server's local time unless
 * `UsageSettings.timezone` names one). `weekly`: Monday 00:00 to the end of Sunday.
 * `monthly`: the calendar month.
 */
export const ProviderBudgetPeriod = z.enum(["weekly", "monthly"]);
export type ProviderBudgetPeriod = z.infer<typeof ProviderBudgetPeriod>;

/** An allowance for one provider, in its own unit and period. */
export const ProviderBudget = z.object({
  id: Id,
  /** The provider it is about (budgets are keyed by provider id). */
  provider: ProviderId,
  unit: BudgetUnit,
  /** The allowance per period, in `unit`. */
  limit: z.number().positive(),
  period: ProviderBudgetPeriod,
  /** Warn once use reaches this share of the limit (and again when it is exceeded). */
  warnAtPercent: z.int().min(1).max(100).default(80),
  enabled: z.boolean().default(true),
});
export type ProviderBudget = z.infer<typeof ProviderBudget>;
export type ProviderBudgetInit = z.input<typeof ProviderBudget>;

/** Where a provider budget stands in its current period. */
export const ProviderBudgetStatus = z.object({
  budget: ProviderBudget,
  /** The provider's display name, for labels. */
  providerName: z.string(),
  /** First local day of the current period. */
  periodStart: z.iso.date(),
  /** Last local day of the current period (inclusive). */
  periodEnd: z.iso.date(),
  /** Use so far this period, in the budget's unit. */
  used: z.number().nonnegative(),
  /** `used` as a share of the limit, in percent (can pass 100). */
  percent: z.number().nonnegative(),
  state: z.enum(["ok", "warning", "exceeded"]),
  /** Part of a `usd` figure was priced from the price table rather than reported. */
  estimated: z.boolean(),
});
export type ProviderBudgetStatus = z.infer<typeof ProviderBudgetStatus>;
