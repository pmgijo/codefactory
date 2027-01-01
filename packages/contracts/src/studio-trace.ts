import type { StudioCapability, StudioCapabilityState } from "./studio";
import {
  STUDIO_CODE_SOURCE,
  type StudioAppProfile,
  type StudioCodebase,
  type StudioEvidence,
} from "./studio-evidence";
import { isNonProduct } from "./studio-home-check";
import {
  expectedToChange,
  type StudioCodeRef,
  type StudioContract,
  type StudioLegacyModule,
  type StudioParity,
  type StudioParityItem,
  type StudioValueTrace,
} from "./studio-legacy";

/**
 * A capability's trace from the old app to the new one (`docs/product-studio.md`): its features
 * on both sides, the rules they enforce with each side's file:line, where people reach it, the
 * data it keeps and what it sends to other systems. Built from what was already read, matched and
 * compared, with no agent call of its own, so it is the same in Studio, in the repository file and
 * in the builder's brief. Each link says whether it is confirmed or only the agents' guess.
 */

/** `confirmed`: both sides were read and compared surely, or a person settled it. */
export type TraceMark = "confirmed" | "guess" | "unchecked";

/** Where a capability stands against the old app, for the Parity map's colours. */
export type TraceParity =
  | "matches"
  | "different"
  | "missing"
  | "unsure"
  | "not-compared"
  | "unmatched"
  | "new";

/** How far a feature's live rules are settled by the compare (rules expected to change aside). */
export interface TraceCoverage {
  total: number;
  /** Matches, or the compare found no gap. */
  done: number;
  different: number;
  missing: number;
  /** Not compared, not accounted for, only in the new app, or a verdict no file shows yet. */
  unsettled: number;
}

export interface TraceFeature {
  id: string;
  name: string;
  module: string;
  oldAt: string;
  /** The capability it belongs to in the new app, or empty for one marked not applicable. */
  newName: string;
  /** The first place the compare saw its rules in the new app, or the capability's own file. */
  newAt: string;
  /** Where the compare found its rules done in the new app (matches), as "path:line". */
  doneAt: string[];
  /** Its rules, each with the compare's status: the feature mapped to its set of rules. */
  rules: { id: string; status: TraceRule["status"] }[];
  coverage: TraceCoverage;
  /** The coverage in words: "3 of 5 rules done · 1 different · 1 missing · 0 not settled". */
  summary: string;
  mark: TraceMark;
  /** The person's call, when they made one: "retire" is "Not applicable". */
  treatment: "carry" | "retire" | null;
  reason: string;
}

export interface TraceRule {
  id: string;
  text: string;
  /**
   * Its compare point's verdict; `no-gap` when its part was compared and the compare said the new
   * app does the same; `unaccounted` when its part was compared but the compare said nothing of
   * it; `not-compared` when its part hasn't been compared; `expected-change` for a rule about the
   * old screens or plumbing (`expectedToChange`), which isn't compared.
   */
  status:
    | StudioParityItem["result"]
    | "no-gap"
    | "unaccounted"
    | "not-compared"
    | "expected-change";
  oldAt: string;
  newAt: string;
  oldSays: string;
  newSays: string;
  mark: TraceMark;
  /** How sure the compare was; null when it wasn't compared. */
  confidence: StudioParityItem["confidence"] | null;
  /** What happens to it next, in a few words. */
  next: string;
  /** Why the verdict can't be relied on yet, when it can't (`StudioParityItem.unsure`). */
  unsure: string | null;
}

export interface TraceField {
  name: string;
  type: string;
  oldFrom: string;
  newFrom: string;
  values: StudioValueTrace[];
  /** Old enum values, when the compare didn't trace them. */
  oldValues: string[];
  result: StudioParityItem["result"] | "not-compared";
  mark: TraceMark;
}

export interface TraceContract {
  id: string;
  name: string;
  system: string;
  target: string;
  oldAt: string;
  newAt: string;
  fields: TraceField[];
  /** Fields that send the same as the old app did, of those compared. */
  same: number;
  compared: number;
  /** The new app doesn't make this call: it does the job another way, so it is no gap. */
  replaced: boolean;
}

export interface CapabilityTrace {
  id: string;
  name: string;
  summary: string;
  state: StudioCapabilityState;
  area: string;
  oldModules: string[];
  newUnits: string[];
  features: TraceFeature[];
  rules: TraceRule[];
  /** How a person goes through it in the old app. */
  steps: string[];
  screens: { kind: "screen" | "endpoint"; name: string; at: string }[];
  data: { name: string; at: string }[];
  contracts: TraceContract[];
  parity: TraceParity;
  /** The person said the old app has nothing like it. */
  newInApp: boolean;
  /** Old features of it the person marked not applicable. */
  notApplicable: number;
  /** When it was last compared; null when never. */
  comparedAt: string | null;
  /** Every link of the trace: confirmed, a guess to check, or the rest not compared yet. */
  links: { confirmed: number; guess: number; total: number };
}

export const refText = (r: StudioCodeRef | null | undefined) =>
  r ? `${r.path}${r.line ? `:${r.line}` : ""}` : "";

const markOf = (i: StudioParityItem | undefined): TraceMark =>
  !i ? "unchecked" : i.confidence === "high" ? "confirmed" : "guess";

const NEXT: Record<TraceRule["status"], string> = {
  matches: "Nothing to do: the new app does the same.",
  different: "Becomes a bug for you to review in Synthesize.",
  missing: "Becomes work to carry over, for you to review in Synthesize.",
  "only-new": "Only the new app does this. Nothing to carry over.",
  "no-gap": "Nothing to do: the compare found no gap for it.",
  unaccounted:
    "Its part was compared but the compare said nothing of it: check it, or compare the capability again.",
  "not-compared": "Not compared yet: comparing the capability checks it.",
  "expected-change":
    "Expected to change in the new app: about the old screens or plumbing, not compared.",
};

/** A feature's coverage from its rules' statuses, rules expected to change left out. */
export function coverageOf(statuses: TraceRule["status"][], unsure: boolean[] = []): TraceCoverage {
  const c: TraceCoverage = { total: 0, done: 0, different: 0, missing: 0, unsettled: 0 };
  statuses.forEach((s, i) => {
    if (s === "expected-change") return;
    c.total += 1;
    if (unsure[i]) c.unsettled += 1;
    else if (s === "matches" || s === "no-gap") c.done += 1;
    else if (s === "different") c.different += 1;
    else if (s === "missing") c.missing += 1;
    else c.unsettled += 1;
  });
  return c;
}

/** The coverage as one line, as the trace and its file show it. */
export const coverageLine = (c: TraceCoverage): string =>
  c.total === 0
    ? "No rules recorded"
    : `${c.done} of ${c.total} rules done · ${c.different} different · ${c.missing} missing · ${c.unsettled} not settled`;

const pathOf = (location: string) => location.replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");

/** The new app's files for a capability: where its code evidence sits, and the map's own refs. */
function newFiles(cap: StudioCapability, area: string, evidence: StudioEvidence[], asIs: AsIs) {
  const ids = new Set(cap.evidence);
  const refs = evidence
    .filter((e) => ids.has(e.id) && e.sourceId === STUDIO_CODE_SOURCE && e.location)
    .map((e) => e.location);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const built =
    asIs.find((d) => same(d.name, area))?.capabilities.find((c) => same(c.name, cap.name)) ??
    asIs.flatMap((d) => d.capabilities).find((c) => same(c.name, cap.name));
  return { refs: [...new Set([...refs, ...(built?.at ?? [])])], units: built?.units ?? [] };
}

type AsIs = StudioCodebase["asIs"];

/** The unit a path sits in: the one whose folder is the longest prefix of it. */
function unitOf(path: string, profiles: StudioAppProfile[]): string | null {
  let best: { module: string; len: number } | null = null;
  for (const p of profiles)
    for (const r of p.folders.length > 0 ? p.folders : [p.module]) {
      const root = r.replace(/\/+$/, "");
      const hit = root === "." || path === root || path.startsWith(`${root}/`);
      if (hit && (!best || root.length > best.len)) best = { module: p.module, len: root.length };
    }
  return best?.module ?? null;
}

export interface TraceInput {
  capability: StudioCapability;
  area: string;
  inventory: StudioLegacyModule[];
  parity: StudioParity | undefined;
  evidence: StudioEvidence[];
  profiles: StudioAppProfile[];
  asIs: AsIs;
  /** Systems the person said stay the same: an old call to one must still be made. */
  sameSystems?: string[];
}

/**
 * Old calls to other systems that the new app makes another way or not at all: it does the job
 * its own way (its own endpoint, another service), so the call is replaced by another design and
 * is no gap, its fields included. Whether the job is done is the business rules' question. A call
 * to a system the person said stays the same must still be made as before, so there it stays a
 * gap. Answers the replaced calls' contract ids.
 */
export function replacedContracts(
  items: StudioParityItem[],
  sameSystems: readonly string[] = [],
): Set<string> {
  return new Set(
    items
      .filter(
        (i) =>
          i.kind === "contract" &&
          i.contractId !== "" &&
          (i.result === "missing" || i.result === "different") &&
          !sameSystems.includes(i.system),
      )
      .map((i) => i.contractId),
  );
}

/** A point about an old call that is replaced by another design (see `replacedContracts`). */
export function replacedCall(i: StudioParityItem, replaced: ReadonlySet<string>): boolean {
  return i.contractId !== "" && replaced.has(i.contractId);
}

/**
 * Where a capability stands against the old app, from its features and its last compare. Points
 * about rules of features the person marked not applicable don't count.
 */
export function traceParity(a: {
  hasOld: boolean;
  parity: StudioParity | undefined;
  newInApp: boolean;
  skipRules?: Set<string>;
  sameSystems?: string[];
}): TraceParity {
  if (!a.hasOld) return a.newInApp ? "new" : "unmatched";
  if (a.parity?.status !== "done") return "not-compared";
  const replaced = replacedContracts(a.parity.items, a.sameSystems);
  const items = a.parity.items.filter(
    (i) => !(i.ruleId && a.skipRules?.has(i.ruleId)) && !replacedCall(i, replaced),
  );
  // A point no real file shows is neither a gap nor a match until it is settled.
  const sure = items.filter((i) => !i.unsure);
  if (sure.some((i) => i.result === "missing")) return "missing";
  if (sure.some((i) => i.result === "different")) return "different";
  if (items.some((i) => i.unsure)) return "unsure";
  // A rule its part was compared for, but that the compare said nothing of, isn't a match yet.
  const named = new Set([
    ...a.parity.same,
    ...a.parity.items.flatMap((i) => (i.ruleId ? [i.ruleId] : [])),
  ]);
  if (a.parity.covered.some((r) => !named.has(r) && !a.skipRules?.has(r))) return "unsure";
  return "matches";
}

/**
 * Ids of the rules that never count as gaps: those of old features the person marked not
 * applicable, and of features that are no product (`isNonProduct`).
 */
export function notApplicableRules(inventory: StudioLegacyModule[]): Set<string> {
  return new Set(
    inventory.flatMap((m) =>
      m.features
        .filter((f) => f.treatment === "retire" || isNonProduct(m.module, f))
        .flatMap((f) => f.rules.map((r) => r.id)),
    ),
  );
}

export function capabilityTrace(input: TraceInput): CapabilityTrace {
  const { capability: cap, area, inventory, evidence, profiles, asIs } = input;
  const skip = notApplicableRules(inventory);
  const items = (input.parity?.status === "done" ? input.parity.items : []).filter(
    (i) => !(i.ruleId && skip.has(i.ruleId)),
  );
  const files = newFiles(cap, area, evidence, asIs);
  const filePaths = new Set(files.refs.map(pathOf));
  const units = [
    ...new Set([
      ...files.units,
      ...[...filePaths].map((p) => unitOf(p, profiles)).filter((u): u is string => Boolean(u)),
    ]),
  ];
  // What is no product (test and script modules, test-like features) is never traced.
  const own = inventory.flatMap((m) =>
    m.features
      .filter(
        (f) =>
          (f.capabilityId === cap.id || (!f.capabilityId && f.suggestedCapabilityId === cap.id)) &&
          !isNonProduct(m.module, f),
      )
      .map((f) => ({ m, f })),
  );
  const firstNew = files.refs[0] ?? "";
  const byRule = new Map(items.filter((i) => i.ruleId).map((i) => [i.ruleId, i]));
  const done = input.parity?.status === "done" ? input.parity : null;
  const same = new Set(done?.same ?? []);
  const covered = new Set(done?.covered ?? []);
  const statusOf = (r: StudioLegacyModule["features"][number]["rules"][number]) => {
    const i = byRule.get(r.id);
    const status: TraceRule["status"] = expectedToChange(r.kind)
      ? "expected-change"
      : (i?.result ??
        (same.has(r.id) ? "no-gap" : covered.has(r.id) ? "unaccounted" : "not-compared"));
    return { i, status };
  };
  const features: TraceFeature[] = own.map(({ m, f }) => {
    const sure = f.capabilityId === cap.id;
    const seen = items.find((i) => i.current && f.rules.some((r) => r.id === i.ruleId));
    const liveRules = f.treatment === "retire" ? [] : f.rules.filter((r) => r.status !== "retired");
    const settled = liveRules.map((r) => ({ id: r.id, ...statusOf(r) }));
    const found = settled.filter((x) => x.status === "matches" && x.i?.current);
    const coverage = coverageOf(
      settled.map((x) => x.status),
      settled.map((x) => Boolean(x.i?.unsure)),
    );
    return {
      id: f.id,
      name: f.name,
      module: m.module,
      oldAt: refText(f.code[0]),
      newName: f.treatment === "retire" ? "" : cap.name,
      newAt: refText(seen?.current) || firstNew,
      doneAt: [...new Set(found.map((x) => refText(x.i?.current)))].slice(0, 6),
      rules: settled.map((x) => ({ id: x.id, status: x.status })),
      coverage,
      summary: coverageLine(coverage),
      mark: sure ? (seen?.confidence === "high" ? "confirmed" : "guess") : "guess",
      treatment: f.treatment,
      reason: f.retireReason ?? "",
    };
  });
  const live = own.filter(({ f }) => f.treatment !== "retire");
  const rules: TraceRule[] = live.flatMap(({ f }) =>
    f.rules
      .filter((r) => r.status !== "retired")
      .map((r) => {
        const { i, status } = statusOf(r);
        return {
          id: r.id,
          text: r.status === "changed" && r.newStatement ? r.newStatement : r.statement,
          status,
          oldAt: refText(i?.legacy ?? r.code),
          newAt: refText(i?.current),
          oldSays: i?.legacySays || r.statement,
          newSays: i?.currentSays ?? "",
          mark: markOf(i),
          confidence: i?.confidence ?? null,
          next: NEXT[status],
          unsure: i?.unsure ?? null,
        };
      }),
  );
  // Points the compare found that aren't one of the rules: validations, fields, edge cases.
  for (const i of items) {
    if (i.ruleId && rules.some((r) => r.id === i.ruleId)) continue;
    if (i.kind === "contract" || i.contractId) continue;
    rules.push({
      id: i.id,
      text: i.subject,
      status: i.result,
      oldAt: refText(i.legacy),
      newAt: refText(i.current),
      oldSays: i.legacySays,
      newSays: i.currentSays,
      mark: markOf(i),
      confidence: i.confidence,
      next: NEXT[i.result],
      unsure: i.unsure,
    });
  }
  const contracts = contractsOf(live, inventory, items, input.sameSystems);
  const inFiles = (at: string) => filePaths.has(pathOf(at));
  const unitProfiles = profiles.filter((p) => units.includes(p.module));
  const screens = unitProfiles
    .flatMap((p) => [
      ...p.screens.filter((s) => inFiles(s.at)).map((s) => ({ kind: "screen" as const, ...s })),
      ...p.endpoints.filter((s) => inFiles(s.at)).map((s) => ({ kind: "endpoint" as const, ...s })),
    ])
    .slice(0, 30);
  const data = unitProfiles.flatMap((p) => p.entities.filter((e) => inFiles(e.at))).slice(0, 30);
  const marks = [
    ...features.map((f) => f.mark),
    ...rules.map((r) => r.mark),
    ...contracts.flatMap((c) => c.fields.map((f) => f.mark)),
  ];
  return {
    id: cap.id,
    name: cap.name,
    summary: cap.summary,
    state: cap.state,
    area,
    oldModules: [...new Set(own.map(({ m }) => m.module))],
    newUnits: units,
    features,
    rules,
    steps: live.flatMap(({ f }) => f.steps).slice(0, 20),
    screens,
    data,
    contracts,
    parity: traceParity({
      hasOld: live.length > 0,
      parity: input.parity,
      newInApp: cap.newInApp,
      skipRules: skip,
      sameSystems: input.sameSystems,
    }),
    newInApp: cap.newInApp,
    notApplicable: own.length - live.length,
    comparedAt: input.parity?.status === "done" ? input.parity.finishedAt : null,
    links: {
      confirmed: marks.filter((m) => m === "confirmed").length,
      guess: marks.filter((m) => m === "guess").length,
      total: marks.length,
    },
  };
}

function contractsOf(
  live: { m: StudioLegacyModule; f: StudioLegacyModule["features"][number] }[],
  inventory: StudioLegacyModule[],
  items: StudioParityItem[],
  sameSystems: string[] = [],
): TraceContract[] {
  const seen = new Map<string, StudioContract>();
  for (const { m, f } of live)
    for (const id of f.contractIds) {
      const c =
        m.contracts.find((x) => x.id === id) ??
        inventory.flatMap((x) => x.contracts).find((x) => x.id === id);
      if (c) seen.set(c.id, c);
    }
  return [...seen.values()].map((c) => {
    const points = items.filter((i) => i.contractId === c.id);
    const fields: TraceField[] = c.fields.map((fd) => {
      const i = points.find((p) => p.subject.toLowerCase().includes(fd.name.toLowerCase()));
      return {
        name: fd.name,
        type: fd.type,
        oldFrom: fd.mapsFrom,
        newFrom: i?.currentSays ?? "",
        values: i?.values ?? [],
        oldValues: fd.values,
        result: i?.result ?? "not-compared",
        mark: markOf(i),
      };
    });
    const compared = fields.filter((f) => f.result !== "not-compared");
    return {
      id: c.id,
      name: c.name,
      system: c.system,
      target: c.target,
      oldAt: refText(c.code),
      newAt: refText(points.find((p) => p.current)?.current),
      fields,
      same: compared.filter((f) => f.result === "matches").length,
      compared: compared.length,
      replaced: replacedContracts(items, sameSystems).has(c.id),
    };
  });
}

/** The trace's file name in the repository: `.codefactory/studio/trace/<slug>.md`. */
export const traceFileName = (name: string) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "capability"
  }.md`;
