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
 * - `credits`: requests weighted by the model's multiplier from `UsageSettings.multipliers`
 *   (a cheaper model can count 0 or less than 1 per request, a premium one several), as
 *   metered plans such as GitHub Copilot's count them. One request per turn CodeFactory
 *   starts (a user or agent prompt), never per tool call inside it; a model with no
 *   multiplier counts 1. Compare it with the provider's own usage page to confirm.
 */
export const BudgetUnit = z.enum(["usd", "tokens", "requests", "credits"]);
export type BudgetUnit = z.infer<typeof BudgetUnit>;

/**
 * A provider budget's period, in the usage timezone (the server's local time unless
 * `UsageSettings.timezone` names one). `weekly`: Monday 00:00 to the end of Sunday.
 * `monthly`: the calendar month.
 */
export const ProviderBudgetPeriod = z.enum(["weekly", "monthly"]);
export type ProviderBudgetPeriod = z.infer<typeof ProviderBudgetPeriod>;

/**
 * How many credits one request to a model counts, for `credits` budgets. User-entered (none
 * are bundled): copy them from the provider plan's published model multipliers.
 */
export const ModelMultiplier = z.object({
  provider: ProviderId,
  /** Model id or prefix; matched exactly, then as the longest prefix at a `-` boundary. */
  model: z.string().min(1),
  /** Credits per request; 0 for models the plan doesn't count. */
  multiplier: z.number().nonnegative(),
  /** Date the multiplier was checked (YYYY-MM-DD). */
  asOf: z.iso.date(),
  /** Where it came from. */
  sourceUrl: z.url().optional(),
});
export type ModelMultiplier = z.infer<typeof ModelMultiplier>;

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
  /**
   * For `credits`: models used this period that have no multiplier, so each of their requests
   * counted 1. Empty for other units.
   */
  unmultipliedModels: z.array(z.string()).default([]),
});
export type ProviderBudgetStatus = z.infer<typeof ProviderBudgetStatus>;
