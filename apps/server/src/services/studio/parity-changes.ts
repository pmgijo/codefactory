import { createHash, randomUUID } from "node:crypto";
import {
  notApplicableRules,
  replacedCall,
  replacedContracts,
  type StudioChange,
  type StudioDoc,
  type StudioLegacyModule,
  type StudioParityItem,
  type StudioStory,
} from "@codefactory/contracts";
import { splitNewCapability } from "./changes";

/**
 * The comparison with the old app as changes for Review: what differs is a bug to fix, what only
 * the old app does is work to carry over, and a feature with no counterpart is a new capability.
 * One piece of work may settle several points (`parity-work.ts` groups them). Points the person
 * already decided, and retired rules, stay out.
 */

type Base = (op: StudioChange["op"], domain: string, title: string) => StudioChange;
type Feature = StudioLegacyModule["features"][number];

const id = (...parts: string[]) =>
  createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 24);

/** One thing the old app does that the new app does differently, or not at all. */
export type Point = {
  /** The same in every run, so a decision on it holds. */
  id: string;
  area: string;
  about: string;
} & (
  | { item: StudioParityItem; capabilityId: string; feature?: undefined }
  | { feature: Feature; capabilityId: string; item?: undefined }
);

/** A piece of work: its title, and what it gives people with how much, when an agent judged it. */
export interface Work {
  title: string;
  points: Point[];
  value?: { line: string; score: number };
}

const story = (title: string, summary: string, criteria: string[], kind: StudioStory["kind"]) =>
  ({
    id: randomUUID(),
    title: title.slice(0, 300),
    summary: summary.slice(0, 4_000),
    acceptanceCriteria: criteria.filter(Boolean).map((c) => c.slice(0, 1_000)),
    status: "proposed",
    issue: null,
    handedAt: null,
    jira: null,
    factoryItemId: null,
    fromBrainstorm: false,
    evidence: [],
    kind,
  }) satisfies StudioStory;

/** What a point already decided on, whether to do it or not, no longer asks. */
function decidedOn(doc: StudioDoc): Set<string> {
  return new Set(
    doc.changes
      .filter((c) => c.status !== "pending")
      .flatMap((c) => [
        c.id,
        ...c.settles,
        ...(c.parity ? [c.parity.id] : []),
        c.capabilityId ?? "",
      ]),
  );
}

/** An open point: different or missing, and resting on real evidence (an unsure one is no work yet). */
const differs = (i: StudioParityItem) =>
  (i.result === "different" || i.result === "missing") && !i.unsure;

/** Every open point but those about calls to other systems, which `callFixes` covers. */
export function parityPoints(doc: StudioDoc, inventory: StudioLegacyModule[], newArea: string) {
  // Retired rules, and every rule of a feature the person marked not applicable, never become work.
  const retired = new Set([
    ...inventory.flatMap((m) =>
      m.features.flatMap((f) => f.rules.filter((r) => r.status === "retired").map((r) => r.id)),
    ),
    ...notApplicableRules(inventory),
  ]);
  const decided = decidedOn(doc);
  const caps = doc.domains.flatMap((d) => d.capabilities.map((cap) => ({ d, cap })));
  const points: Point[] = caps.flatMap(({ d, cap }) => {
    const check = doc.parity.find((p) => p.capabilityId === cap.id && p.status === "done");
    return (check?.items ?? [])
      .filter((i) => differs(i) && !i.contractId)
      .filter((i) => !decided.has(i.id) && !(i.ruleId && retired.has(i.ruleId)))
      .map((item) => ({ id: item.id, area: d.name, about: cap.name, capabilityId: cap.id, item }));
  });
  // An old app's feature mapped to nothing here is a capability the new app doesn't have.
  const onMap = new Set(caps.map((c) => c.cap.id));
  for (const mod of inventory)
    for (const feature of mod.features) {
      if (feature.treatment === "retire") continue;
      if (feature.capabilityId && onMap.has(feature.capabilityId)) continue;
      const capId = `legacy-${id(mod.module, feature.id)}`;
      if (decided.has(capId)) continue;
      const about = feature.capabilityName || feature.name;
      points.push({ id: capId, area: newArea, about, capabilityId: capId, feature });
    }
  return points;
}

/** What one call to another system gets wrong, as one bug for each call. */
export function callFixes(doc: StudioDoc, base: Base): StudioChange[] {
  const decided = decidedOn(doc);
  return doc.domains.flatMap((d) =>
    d.capabilities.flatMap((cap) => {
      const check = doc.parity.find((p) => p.capabilityId === cap.id && p.status === "done");
      const calls = new Map<string, StudioParityItem[]>();
      // An old call the new app does another way is no bug, and nor are its fields.
      const replaced = replacedContracts(check?.items ?? [], doc.sameSystems);
      for (const i of check?.items ?? [])
        if (i.contractId && differs(i) && !replacedCall(i, replaced))
          calls.set(i.contractId, [...(calls.get(i.contractId) ?? []), i]);
      return [...calls.values()]
        .map((items) => callFix(base, d.name, cap.id, items))
        .filter((fix) => !decided.has(fix.id));
    }),
  );
}

const both = (i: StudioParityItem) =>
  [
    i.legacySays && `The old app: ${i.legacySays}`,
    `The new app: ${i.currentSays || "doesn't do it."}`,
  ].filter((l) => l !== "");

/** What has to hold once a point is settled, in the old app's own terms. */
const holds = (p: Point): string[] =>
  p.item
    ? [
        p.item.legacySays
          ? `${p.item.legacySays}${p.item.ruleId ? ` (${p.item.ruleId})` : ""}`
          : p.item.subject,
      ]
    : p.feature.rules
        .filter((r) => r.status !== "retired")
        .map((r) => `${r.newStatement || r.statement} (${r.id})`);

/** Criteria one story carries at most; what is over goes into its summary. */
const CRITERIA = 30;

/** One piece of work as a change: a capability to add, something to carry over, or a bug. */
export function workChange(runId: string, base: Base, work: Work): StudioChange[] {
  const [first] = work.points;
  if (!first) return [];
  const added = work.points.find((p) => p.feature);
  const lead = added ?? first;
  const items = work.points.flatMap((p) => (p.item ? [p.item] : []));
  const doubt = items.length === work.points.length && items.every((i) => i.confidence === "low");
  const checks = work.points.flatMap(holds);
  const summary = [
    ...(added?.feature ? [added.feature.summary] : []),
    ...items.flatMap((i) => (items.length > 1 ? [`${i.subject}`, ...both(i)] : both(i))),
    ...checks.slice(CRITERIA),
  ].join("\n");
  const common = {
    settles: work.points.map((p) => p.id),
    ...(work.value ? { value: work.value.score, why: work.value.line } : {}),
  };
  const bug = !added && (doubt || items.some((i) => i.result === "different"));
  const does = story(work.title, summary, checks.slice(0, CRITERIA), bug ? "bug" : "story");
  if (bug) {
    const main = items.find((i) => i.result === "different") ?? items[0];
    return [
      {
        ...base("add-bug", lead.area, work.title),
        id: `bug-${lead.id}`,
        capabilityId: lead.capabilityId,
        story: does,
        parity: main ?? null,
        why: doubt
          ? "The comparison wasn't sure this differs; look at both sides before adding it."
          : "The new app does it differently from the old app.",
        ...common,
      },
    ];
  }
  const epic = {
    id: id(lead.id, "carry-over"),
    title: work.title.slice(0, 300),
    summary: summary.slice(0, 4_000),
    source: { kind: "code" as const, ref: null, label: "Parity check" },
    stories: [does],
    jira: null,
    review: null,
    decision: null,
  };
  if (!added?.feature) {
    return [
      {
        ...base("add-epic", lead.area, work.title),
        id: id(runId, epic.id),
        capabilityId: lead.capabilityId,
        epicId: epic.id,
        epic,
        after: [work.title, ...items.map((i) => `- ${i.subject}`)].join("\n"),
        why: "The old app does this, and the new app doesn't yet.",
        ...common,
      },
    ];
  }
  const name = added.about;
  const why = work.value?.line ?? "The old app does this, and nothing in the new app does yet.";
  // Accepting the work puts the capability on the map too, so it is one decision.
  const parts = splitNewCapability({
    ...base("add-capability", lead.area, `Add capability ${name}`),
    id: id(runId, lead.capabilityId),
    capabilityId: lead.capabilityId,
    capability: {
      id: lead.capabilityId,
      name,
      summary: added.feature.summary,
      state: "missing",
      target: "",
      builtCheck: null,
      confirmed: null,
      newInApp: false,
      scope: null,
      gap: {
        impact: "medium",
        line: "The old app does this; the new app doesn't yet.",
        goalId: null,
      },
      decision: null,
      evidence: [],
      epics: [epic],
    },
    after: [name, added.feature.summary].filter(Boolean).join("\n"),
    ...common,
    why,
  });
  return parts.filter((c) => c.op === "add-epic").map((c) => ({ ...c, why }));
}

/** The title of a point's work when no agent worded it. */
export const plainTitle = (p: Point): string =>
  p.item
    ? `${p.item.confidence === "low" ? "Check" : p.item.result === "missing" ? "Add" : "Fix"}: ${p.item.subject}`
    : `Add: ${p.about}`;

/** One call to another system that doesn't send what the old app sends, as one bug. */
function callFix(
  base: Base,
  domain: string,
  capabilityId: string,
  items: StudioParityItem[],
): StudioChange {
  const first = items[0] as StudioParityItem;
  const system = first.system || "the other system";
  const sure = items.some((i) => i.confidence !== "low");
  const gone = items.some((i) => i.kind === "contract" && i.result === "missing");
  const title = gone
    ? `${sure ? "Add" : "Check"} the call to ${system}`
    : `${sure ? "Send" : "Check that we send"} ${system} exactly what the old app sends`;
  const checks = items.flatMap((i) =>
    i.kind === "enum"
      ? i.values
          .filter((v) => !v.ok)
          .map((v) =>
            v.legacy === null
              ? `"${v.sent ?? v.current}" is not sent to ${system}, which doesn't know it`
              : v.current
                ? `"${v.current}" is sent to ${system} as "${v.legacy}"`
                : `"${v.legacy}" can be sent to ${system}`,
          )
      : [`${i.subject}: ${i.legacySays || "left out, as in the old app"}`],
  );
  return {
    ...base("add-bug", domain, title),
    // The same differences are the same bug; new ones are worth asking about again.
    id: `call-${id(...items.map((i) => i.id).sort())}`,
    capabilityId,
    story: story(
      title,
      items.flatMap((i) => [i.subject, ...both(i)]).join("\n"),
      checks.slice(0, CRITERIA),
      "bug",
    ),
    parity: first,
    value: sure ? 5 : null,
    why: sure
      ? `${system} isn't changing, so it has to get the same calls as today.`
      : "The code for this call wasn't clear; look at both sides before adding it.",
  };
}
