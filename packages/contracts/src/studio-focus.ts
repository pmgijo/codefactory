import { z } from "zod";
import { Timestamp } from "./common";

/**
 * The project's focus in Product Studio (`docs/product-studio.md`): the part of the business the
 * new app serves, such as "Home loan top-up", when the old app does much more (other products,
 * other journeys). Each old feature and new capability is tagged with the product and journey it
 * serves, or as shared by all; what is out of focus goes faint, counts as no gap and is planned
 * by nothing, without being marked not applicable, so widening the focus brings it back.
 */

const Text = (max: number) => z.string().trim().max(max);

/** What a feature or capability serves, as the agents tagged it or the person settled it. */
export const StudioScope = z.object({
  /** The product, such as "Home loan" or "Credit card"; empty when it can't be told. */
  product: Text(80).default(""),
  /** The journey, such as "Top-up" or "Origination"; empty when it can't be told. */
  journey: Text(80).default(""),
  /** Used by every product (identity checks, the credit bureau): in every focus. */
  shared: z.boolean().default(false),
  confidence: z.enum(["high", "medium", "low"]).catch("medium"),
  /** The person settled it, so tagging again leaves it as it is. */
  confirmed: z.boolean().default(false),
  /**
   * Why it waits for the person: its matched feature or capability says otherwise, or the agents
   * weren't sure. Null once settled.
   */
  flag: Text(300).nullable().default(null),
  /**
   * The part of the business an old feature belongs to, such as "Pricing" or "Settlement", for
   * the old app's map. Missing until it is placed; empty when the agents couldn't tell.
   */
  area: Text(80).optional(),
});
export type StudioScope = z.infer<typeof StudioScope>;

/** The focus: a line for people, and the products and journeys it takes in. */
export const StudioFocus = z.object({
  label: Text(120).min(1),
  products: z.array(Text(80).min(1)).max(40).default([]),
  /** Empty for every journey of those products. */
  journeys: z.array(Text(80).min(1)).max(40).default([]),
  /** The agents proposed it from the vision, and the person hasn't changed it. */
  proposed: z.boolean().default(false),
});
export type StudioFocus = z.infer<typeof StudioFocus>;

/** Tagging what both apps do with product and journey: a step after matching, like it. */
export const StudioScopeTagging = z.object({
  status: z.enum(["tagging", "done", "failed"]),
  basis: z.string().max(64),
  step: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioScopeTagging = z.infer<typeof StudioScopeTagging>;

/** Set the focus, or clear it (null) to see everything. */
export const SetStudioFocusRequest = z.object({ focus: StudioFocus.nullable() });
export type SetStudioFocusRequest = z.infer<typeof SetStudioFocusRequest>;

/** The person's word on what an old feature (`featureId`) or a capability serves. */
export const SetStudioScopeRequest = z
  .object({
    featureId: z.string().min(1).max(60).optional(),
    capabilityId: z.string().min(1).max(200).optional(),
    product: z.string().trim().max(80),
    journey: z.string().trim().max(80),
    shared: z.boolean(),
  })
  .refine((r) => Boolean(r.featureId) !== Boolean(r.capabilityId), {
    message: "Name one old feature or one capability",
  });
export type SetStudioScopeRequest = z.infer<typeof SetStudioScopeRequest>;

/** The person's word on many tags at once, such as a whole group of tags to check. */
export const SetStudioScopesRequest = z.object({
  items: z.array(SetStudioScopeRequest).min(1).max(5_000),
});
export type SetStudioScopesRequest = z.infer<typeof SetStudioScopesRequest>;

/** Put old features' tags back as they were before a change: the undo of a tap. */
export const RestoreStudioScopesRequest = z.object({
  items: z
    .array(z.object({ featureId: z.string().min(1).max(60), scope: StudioScope.nullable() }))
    .min(1)
    .max(5_000),
});
export type RestoreStudioScopesRequest = z.infer<typeof RestoreStudioScopesRequest>;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Whether something is in the focus. Shared things are in every focus; something not tagged yet,
 * or tagged with no product, stays in, so nothing disappears for want of a tag, unless its journey
 * is known and the focus names other journeys (origination, under a top-up focus).
 */
export function inFocus(scope: StudioScope | null | undefined, focus: StudioFocus | null): boolean {
  if (!focus || focus.products.length === 0) return true;
  if (!scope || scope.shared) return true;
  if (!scope.product)
    return (
      focus.journeys.length === 0 ||
      !scope.journey ||
      focus.journeys.some((j) => same(j, scope.journey))
    );
  if (!focus.products.some((p) => same(p, scope.product))) return false;
  return (
    focus.journeys.length === 0 ||
    !scope.journey ||
    focus.journeys.some((j) => same(j, scope.journey))
  );
}

/** The products and journeys tagged, most common first, for the focus picker. */
export function scopeChoices(scopes: (StudioScope | null | undefined)[]) {
  const count = (key: "product" | "journey") => {
    const n = new Map<string, number>();
    for (const s of scopes) if (s && !s.shared && s[key]) n.set(s[key], (n.get(s[key]) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
  };
  return {
    products: count("product"),
    journeys: count("journey"),
    shared: scopes.filter((s) => s?.shared).length,
  };
}
