import { createHash } from "node:crypto";
import {
  isNonProduct,
  type StudioLegacyModule,
  type StudioParityItem,
} from "@codefactory/contracts";
import { z } from "zod";
import { someText, text, upTo } from "./lenient";

/** What one capability's compare answers, and how each point of it is settled. */

export const Ref = z
  .object({ path: someText(1_000), line: z.int().positive().nullable().catch(null) })
  .nullable()
  .catch(null);

export const Answer = z.object({
  items: upTo(
    z.object({
      subject: someText(300),
      kind: z
        .enum([
          "rule",
          "validation",
          "calculation",
          "mapping",
          "field",
          "edge-case",
          "error-handling",
          "enum",
          "navigation",
        ])
        .catch("rule"),
      result: z.enum(["matches", "different", "missing", "only-new"]),
      values: upTo(
        z.object({
          legacy: text(200).nullable().catch(null).default(null),
          current: text(200).nullable().catch(null).default(null),
          at: Ref.default(null),
        }),
        80,
      ).default([]),
      legacy: Ref.default(null),
      current: Ref.default(null),
      legacySays: text(1_000).default(""),
      currentSays: text(1_000).default(""),
      confidence: z.enum(["high", "medium", "low"]).catch("medium"),
      ruleId: z.string().trim().max(60).nullable().catch(null).default(null),
    }),
    150,
  ).default([]),
  /** The listed rules the new app does with the same outcome (a compare in parts). */
  same: upTo(z.string().trim().max(60), 400).catch([]).default([]),
  /** The listed rules the code shown can't settle, for the focused second stage. */
  unknown: upTo(z.string().trim().max(60), 400).catch([]).default([]),
});

/**
 * The legacy features mapped to each capability, without what the person retired and without
 * what is no product feature (`isNonProduct` in the contracts).
 */
export function legacyByCapability(
  inventory: StudioLegacyModule[],
): Map<string, { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[]> {
  const out = new Map<
    string,
    { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] }[]
  >();
  for (const mod of inventory)
    for (const feature of mod.features) {
      if (!feature.capabilityId || feature.treatment === "retire") continue;
      if (isNonProduct(mod.module, feature)) continue;
      out.set(feature.capabilityId, [...(out.get(feature.capabilityId) ?? []), { mod, feature }]);
    }
  return out;
}

/**
 * One point with an id that stays the same across checks, so a decision on it holds. For a set of
 * values the verdict follows from the values: each old one needs a new one, whatever its name.
 */
export function settleItem(
  capabilityId: string,
  i: z.infer<typeof Answer>["items"][number],
): StudioParityItem {
  const id = createHash("sha1")
    .update(`${capabilityId}|${i.kind}|${i.subject.toLowerCase()}`)
    .digest("hex")
    .slice(0, 16);
  const base = {
    ...i,
    id,
    system: "",
    contractId: "",
    searched: null,
    wide: false,
    unsure: null,
    chunk: null,
  };
  const old = i.values.filter((v) => v.legacy !== null);
  if (i.kind !== "enum" || old.length === 0) return { ...base, values: [] };
  const lost = old.filter((v) => v.current === null);
  return {
    ...base,
    values: i.values.map((v) => ({
      ...v,
      sent: null,
      ok: v.legacy === null || v.current !== null,
    })),
    result: lost.length === 0 ? "matches" : lost.length === old.length ? "missing" : "different",
    currentSays: lost.length
      ? `Nothing in the new app stands for ${lost.map((v) => `"${v.legacy}"`).join(", ")}.`.slice(
          0,
          1_000,
        )
      : i.currentSays,
  };
}

/** A rule id reduced to what tells it apart: upper case, single dashes, no leading zeros. */
const idKey = (id: string) =>
  id
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/(^|-)0+(?=\d)/g, "$1")
    .replace(/^-+|-+$/g, "");

/**
 * The listed rule a model's answer means, or null. Models write ids loosely ("br-loans-1",
 * "BR LOANS 001", "Rule BR-LOANS-001"): case, spacing, punctuation, leading zeros and words around
 * the id don't matter, as long as exactly one listed rule fits.
 */
export function ruleIdIn(raw: string | null | undefined, ids: Iterable<string>): string | null {
  if (!raw) return null;
  const list = [...ids];
  if (list.includes(raw)) return raw;
  const key = idKey(raw);
  if (!key) return null;
  const exact = list.filter((id) => idKey(id) === key);
  if (exact.length === 1) return exact[0] ?? null;
  const inside = list.filter((id) => `-${key}-`.includes(`-${idKey(id)}-`));
  return inside.length === 1 ? (inside[0] ?? null) : null;
}
