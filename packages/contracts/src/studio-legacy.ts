import { z } from "zod";
import { Timestamp } from "./common";
import { StudioScope } from "./studio-focus";

/**
 * Product Studio's legacy mapping (`docs/product-studio.md`): an old app's code, scanned module
 * by module, as features with their business rules and downstream calls. Each module's inventory
 * is one JSON file in the project (`.codefactory/studio/legacy/<module>.json`), so it is
 * reviewed and versioned like code; the Studio record keeps only which modules were scanned.
 */

const Text = (max: number) => z.string().trim().max(max);

/** Where in the legacy code something is: a path in the legacy folder and, when known, a line. */
export const StudioCodeRef = z.object({
  path: Text(1_000).min(1),
  line: z.int().positive().nullable().default(null),
});
export type StudioCodeRef = z.infer<typeof StudioCodeRef>;

/**
 * A business rule of a legacy feature, with a stable id (`BR-<MODULE>-001`). It becomes an
 * acceptance criterion, carrying the id, of the stories that carry the feature over. A changed
 * rule keeps the old statement beside the new; a retired one carries the reason.
 */
/**
 * What kind of rule an old rule is: business rules (policy, calculation, validation) are compared;
 * rules about the old screens (ux) or the plumbing (technical) are expected to change in the new
 * app and aren't compared.
 */
export const StudioRuleKind = z.enum(["policy", "calculation", "validation", "ux", "technical"]);
export type StudioRuleKind = z.infer<typeof StudioRuleKind>;

/** Rules of these kinds are expected to change in a modernisation, so they aren't compared. */
export const expectedToChange = (kind: StudioRuleKind | null | undefined): boolean =>
  kind === "ux" || kind === "technical";

export const StudioLegacyRule = z.object({
  id: Text(60).min(1),
  statement: Text(1_000).min(1),
  code: StudioCodeRef.nullable().default(null),
  status: z.enum(["keep", "changed", "retired"]).default("keep"),
  /** For a changed rule: what it says in the new product. */
  newStatement: Text(1_000).nullable().default(null),
  /** For a retired rule: why it goes. */
  reason: Text(1_000).nullable().default(null),
  /**
   * Its kind: only business rules (policy, calculation, validation) must carry over. Null (or
   * absent) is not told apart yet, and is compared like a business rule.
   */
  kind: StudioRuleKind.nullable().catch(null).optional(),
});
export type StudioLegacyRule = z.infer<typeof StudioLegacyRule>;

/**
 * A call the legacy code makes to another system, kept as a contract: its payload's fields
 * (with enums and where each maps from). Stories that touch it point at it, and its test checks
 * that the new code sends the same payload as the legacy code did.
 */
export const StudioContract = z.object({
  id: Text(60).min(1),
  name: Text(300).min(1),
  /** The endpoint or queue called, such as "POST /orders". */
  target: Text(500).default(""),
  /** The other system, such as "Valuation service"; empty on scans from before it was asked for. */
  system: Text(200).default(""),
  code: StudioCodeRef.nullable().default(null),
  fields: z
    .array(
      z.object({
        name: Text(200).min(1),
        type: Text(100).default(""),
        /** The allowed values, for an enum. */
        values: z.array(Text(200)).max(50).default([]),
        /** Where its value comes from in the legacy code. */
        mapsFrom: Text(300).default(""),
      }),
    )
    .max(80)
    .default([]),
});
export type StudioContract = z.infer<typeof StudioContract>;

/**
 * A feature of the old app, mapped to a capability on the map. Its treatment is the person's
 * call: carry it over (linked one-to-one to a target epic) or retire it. A feature carried over
 * with no epic linked is a gap.
 */
export const StudioLegacyFeature = z.object({
  id: Text(60).min(1),
  name: Text(300).min(1),
  summary: Text(2_000).default(""),
  /** The capability on the map it belongs to, or null when none fits yet. */
  capabilityId: z.string().nullable().default(null),
  /** The capability the scan suggested by name, when none on the map fitted. */
  capabilityName: Text(200).default(""),
  code: z.array(StudioCodeRef).max(20).default([]),
  treatment: z.enum(["carry", "retire"]).nullable().default(null),
  /** The product and journey it serves (`studio-focus.ts`); null until tagged. */
  scope: StudioScope.nullable().default(null),
  /** For a retired feature ("Not applicable"): why, in a line, when the person gave one. */
  retireReason: Text(300).nullable().default(null),
  /** For a feature carried over: the target epic that builds it. */
  epicId: z.string().nullable().default(null),
  /**
   * When matching couldn't settle where it belongs: the agents' best guess, picked in advance for
   * the person to confirm; null when their best guess is that the new app doesn't do it yet.
   */
  suggestedCapabilityId: z.string().nullable().default(null),
  /** What the agents' home check found for it, when it ran (`studio-home-check.ts`). */
  homeCheck: z
    .object({
      /** Whether it serves the focus the check ran under; "out" sets it aside while that holds. */
      fit: z.enum(["in", "out"]),
      /** The focus it was judged under (`focusKey`); a different focus asks again. */
      focusKey: z.string().max(400),
      /** Where the new app does it, as found in the new app's saved read; null when it doesn't. */
      capabilityId: z.string().nullable().default(null),
      /** The new app's files that show it. */
      files: z.array(Text(400)).max(6).default([]),
      reason: Text(300).default(""),
      /** The person brought it back into the focus. */
      keep: z.boolean().default(false),
      at: z.string().max(40),
    })
    .nullable()
    .default(null),
  rules: z.array(StudioLegacyRule).max(200).default([]),
  /** How a person reaches it and goes through it, screen by screen. */
  steps: z.array(Text(300)).max(20).default([]),
  /** Ids of the contracts (in the same module) it calls. */
  contractIds: z.array(z.string()).max(40).default([]),
});
export type StudioLegacyFeature = z.infer<typeof StudioLegacyFeature>;

/** One module's inventory: the file `.codefactory/studio/legacy/<slug>.json`. */
export const StudioLegacyModule = z.object({
  /** The module's folder, relative to the legacy source. */
  module: Text(1_000).min(1),
  /** Short upper-case code used in ids, such as LOANS. */
  code: Text(20).min(1),
  scannedAt: Timestamp,
  features: z.array(StudioLegacyFeature).max(3_000).default([]),
  contracts: z.array(StudioContract).max(2_000).default([]),
});
export type StudioLegacyModule = z.infer<typeof StudioLegacyModule>;

/** How far a piece of work is, for a progress bar. */
export const StudioProgress = z.object({
  done: z.int().nonnegative(),
  total: z.int().nonnegative(),
});
export type StudioProgress = z.infer<typeof StudioProgress>;

/** A module's scan, as the Studio record keeps it. */
export const StudioLegacyScan = z.object({
  module: Text(1_000).min(1),
  /** The folders it covers, when an area needed only some of a module; empty for all of it. */
  folders: z.array(Text(1_000)).max(1_000).default([]),
  status: z.enum(["scanning", "done", "failed"]),
  startedAt: Timestamp,
  error: z.string().nullable().default(null),
  /** A hash of the module's code when scanned: mapping again skips a module that hasn't changed. */
  hash: z.string().nullable().default(null),
  /** While `scanning`: the pieces of its code read so far; null while it waits for its turn. */
  progress: StudioProgress.nullable().default(null),
});
export type StudioLegacyScan = z.infer<typeof StudioLegacyScan>;

/**
 * Matching the old app's features to the new app's capabilities: a step of its own, run once both
 * apps are read, and again when either is read again (`basis` is a fingerprint of both reads).
 * The agents match everything, then look for each leftover in the new app's code; what is still
 * unclear (`unclear`) waits for the person with a best guess picked.
 */
export const StudioLegacyMatch = z.object({
  status: z.enum(["matching", "done", "failed"]),
  basis: z.string().max(64),
  step: z.string().nullable().default(null),
  matched: z.int().nonnegative().default(0),
  unclear: z.int().nonnegative().default(0),
  error: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioLegacyMatch = z.infer<typeof StudioLegacyMatch>;

/**
 * Read again's first step: checking which of the old app's modules changed since they were read,
 * by fingerprinting their files. After a restart every file is read once for that, which takes a
 * while on a large app, so it shows how far it is, and says when nothing changed.
 */
export const StudioLegacyCheck = z.object({
  status: z.enum(["checking", "done"]),
  step: z.string().nullable().default(null),
  /** Once done: how many modules changed or are new. */
  changed: z.int().nonnegative().nullable().default(null),
  at: Timestamp,
});
export type StudioLegacyCheck = z.infer<typeof StudioLegacyCheck>;

/** The legacy side of the view: the modules there are, their scans and inventories. */
export const StudioLegacyView = z.object({
  /** The legacy source's id, or null when there's none. */
  sourceId: z.string().nullable(),
  /** Modules found in the legacy folder (its top folders, or apps/*, packages/* and the like). */
  modules: z.array(z.string()),
  scans: z.array(StudioLegacyScan),
  /**
   * The inventory. Over HTTP the view carries it empty, with `inventoryVersion` naming the files
   * it would hold; the inventory itself comes from `legacy/inventory`, read once per version.
   */
  inventory: z.array(StudioLegacyModule),
  /** Names the inventory's files as they are now (names, sizes, times); empty without any. */
  inventoryVersion: z.string().default(""),
});
export type StudioLegacyView = z.infer<typeof StudioLegacyView>;

/** The old app's inventory and the version it is, from `legacy/inventory`. */
export const StudioLegacyInventory = z.object({
  version: z.string(),
  inventory: z.array(StudioLegacyModule),
});
export type StudioLegacyInventory = z.infer<typeof StudioLegacyInventory>;

/** Scan one legacy module. */
export const ScanLegacyModuleRequest = z.object({ module: z.string().trim().min(1).max(1_000) });
export type ScanLegacyModuleRequest = z.infer<typeof ScanLegacyModuleRequest>;

/** The person's call on a legacy feature: its treatment and the epic that builds it. */
export const UpdateLegacyFeatureRequest = z.object({
  treatment: z.enum(["carry", "retire"]).nullable().optional(),
  epicId: z.string().nullable().optional(),
  capabilityId: z.string().nullable().optional(),
  /** Why a retired feature is not applicable; cleared when it is no longer retired. */
  reason: z.string().trim().max(300).nullable().optional(),
});
export type UpdateLegacyFeatureRequest = z.infer<typeof UpdateLegacyFeatureRequest>;

/** The person's call on many old features at once, such as a whole module's best guesses. */
export const UpdateLegacyFeaturesRequest = z.object({
  items: z
    .array(UpdateLegacyFeatureRequest.extend({ featureId: z.string().min(1).max(60) }))
    .min(1)
    .max(10_000),
});
export type UpdateLegacyFeaturesRequest = z.infer<typeof UpdateLegacyFeaturesRequest>;

/** Change a business rule: keep it, change it (new statement), or retire it (reason). */
export const UpdateLegacyRuleRequest = z
  .object({
    status: z.enum(["keep", "changed", "retired"]),
    newStatement: z.string().trim().max(1_000).optional(),
    reason: z.string().trim().max(1_000).optional(),
  })
  .refine((r) => r.status !== "changed" || Boolean(r.newStatement), {
    message: "A changed rule needs its new statement",
  })
  .refine((r) => r.status !== "retired" || Boolean(r.reason), {
    message: "A retired rule needs a reason",
  });
export type UpdateLegacyRuleRequest = z.infer<typeof UpdateLegacyRuleRequest>;

/** Say whether a system the old app calls changes too; until then its calls must stay the same. */
export const SetStudioSystemRequest = z.object({
  system: z.string().trim().min(1).max(300),
  changed: z.boolean(),
});
export type SetStudioSystemRequest = z.infer<typeof SetStudioSystemRequest>;

/**
 * What becomes of systems the old app calls, many at once: "same" (the new app must make exactly
 * today's calls), "changed" (it is rebuilt too, so differences aren't flagged) or "dropped" (the
 * new app won't call it, so missing calls to it aren't flagged).
 */
export const StudioSystemState = z.enum(["same", "changed", "dropped"]);
export type StudioSystemState = z.infer<typeof StudioSystemState>;
export const SetStudioSystemsRequest = z.object({
  items: z
    .array(
      z.object({
        system: z.string().trim().min(1).max(300),
        /** "unset" takes a choice back (Undo), leaving the system undecided. */
        state: z.union([StudioSystemState, z.literal("unset")]),
      }),
    )
    .min(1)
    .max(5_000),
});
export type SetStudioSystemsRequest = z.infer<typeof SetStudioSystemsRequest>;

/**
 * One value of a fixed set (a status, a type), traced from the old app to the new one. The new
 * app may use a value of its own; `ok` says it stands for the old one and, in a call to another
 * system, that the code turns it into exactly what that system expects before sending it.
 */
export const StudioValueTrace = z.object({
  /** The old app's value; null for one only the new app has. */
  legacy: z.string().max(200).nullable().default(null),
  /** The new app's own value; null when nothing stands for the old one. */
  current: z.string().max(200).nullable().default(null),
  /** What really goes out in a call to another system; null outside one, or when never converted. */
  sent: z.string().max(200).nullable().default(null),
  /** Where the new code defines or converts it. */
  at: StudioCodeRef.nullable().default(null),
  ok: z.boolean(),
});
export type StudioValueTrace = z.infer<typeof StudioValueTrace>;

/**
 * One point of a parity check: something the old app does (a rule, a validation, a
 * calculation, a field, a set of values, a way through its screens, an edge case, error handling,
 * a call to another system) compared with what the new app does, with where each side does it.
 * How either stores its data isn't compared.
 */
export const StudioParityItem = z.object({
  id: Text(60).min(1),
  subject: Text(300).min(1),
  kind: z
    .enum([
      "rule",
      "validation",
      "calculation",
      "mapping",
      "field",
      "edge-case",
      "error-handling",
      "contract",
      "enum",
      "navigation",
    ])
    .catch("rule"),
  /** `different`: both do it, differently. `missing`: only the old app does it. */
  result: z.enum(["matches", "different", "missing", "only-new"]),
  legacy: StudioCodeRef.nullable().default(null),
  current: StudioCodeRef.nullable().default(null),
  legacySays: Text(1_000).default(""),
  currentSays: Text(1_000).default(""),
  confidence: z.enum(["high", "medium", "low"]).catch("medium"),
  /** The legacy business rule it checks, when one (`BR-<MODULE>-001`). */
  ruleId: Text(60).nullable().default(null),
  /** For a point about a call to another system: the system, and the legacy contract's id. */
  system: Text(300).default(""),
  contractId: Text(60).default(""),
  /** For a set of values: each traced from the old app to the new. */
  values: z.array(StudioValueTrace).max(200).default([]),
  /**
   * For a point first read as missing: the whole new app was searched for it. `found` turned it
   * into a match or a difference; `not-found` keeps it missing. Null when not searched.
   */
  searched: z.enum(["found", "not-found"]).nullable().default(null),
  /**
   * The search covered the whole app: every app and module of the new one for a missing point,
   * the whole old app for one only in the new. False for older searches of a few modules.
   */
  wide: z.boolean().default(false),
  /**
   * Why the verdict can't be relied on, when it can't: no real file shows it (only a folder, a
   * test or nothing), the old side rests on a config file, or the whole app wasn't searched yet.
   * An unsure point is neither a gap nor a match until it is settled.
   */
  unsure: Text(300).nullable().default(null),
  /** Which part of the capability's old code it came from, when compared in parts. */
  chunk: z.int().min(0).nullable().default(null),
});
export type StudioParityItem = z.infer<typeof StudioParityItem>;

/**
 * The parity check of one capability: the legacy features mapped to it, compared rule by rule
 * and field by field with the new app's code for it. `hash` covers both sides, so checking again
 * skips a capability where neither changed.
 */
export const StudioParity = z.object({
  capabilityId: z.string().min(1),
  status: z.enum(["checking", "done", "failed"]),
  startedAt: Timestamp,
  finishedAt: Timestamp.nullable().default(null),
  hash: z.string().nullable().default(null),
  items: z.array(StudioParityItem).max(3_000).default([]),
  error: z.string().nullable().default(null),
  /**
   * The checks that couldn't finish, each with why: "main" (the business rules) or
   * "contract:<id>" (one call to a system that doesn't change). Kept through later runs and
   * restarts until that check succeeds. Any here keeps the status "failed", with the points of
   * the checks that finished kept for when the rest pass. A failing check is asked again only on
   * the person's Retry, never by itself.
   */
  failed: z
    .array(
      z.object({
        check: z.string().min(1).max(200),
        name: z.string().max(300),
        error: z.string().max(500),
      }),
    )
    .max(200)
    .default([]),
  /**
   * The old rules in the parts that were compared, and of them the ones the compare said the new
   * app does the same. A rule compared with no point and not said to be the same was not
   * accounted for: shown as such, so a quiet miss is seen.
   */
  covered: z.array(z.string().max(60)).max(10_000).default([]),
  same: z.array(z.string().max(60)).max(10_000).default([]),
  /** While it is being checked: its status before this run, put back if the run stops. */
  before: z.enum(["done", "failed"]).nullable().default(null),
  /**
   * While it is being checked: the agent asks done and in all (the business rules, then one per
   * call to a system that doesn't change), so a long capability shows it is moving.
   */
  steps: z
    .object({ done: z.number().int().min(0), total: z.number().int().min(0) })
    .nullable()
    .default(null),
  /** While it is being checked with its calls spread: the provider its calls stay on. */
  provider: z.string().max(40).nullable().catch(null).default(null),
});
export type StudioParity = z.infer<typeof StudioParity>;

/**
 * A capability's saved compare results, or null when it has none to show: a finished compare, and
 * one being compared again, whose earlier results stay on show (and fill in part by part) until
 * the new run's result replaces them. The heat map, the trace and the counts read only this.
 */
export function parityResults(p: StudioParity | null | undefined): StudioParity | null {
  if (!p) return null;
  return p.status === "done" || (p.status === "checking" && p.before === "done") ? p : null;
}

/**
 * The person's Recompare: one capability (its id), or every one with old features (null), asked
 * again even where answers are saved. It stops at the first capability that fails, like any
 * compare.
 */
export const RecompareStudioParityRequest = z.object({
  capabilityId: z.string().min(1).max(200).nullable().default(null),
});
export type RecompareStudioParityRequest = z.infer<typeof RecompareStudioParityRequest>;
