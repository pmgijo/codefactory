import { randomUUID } from "node:crypto";
import type {
  StudioCapability,
  StudioChange,
  StudioDomain,
  StudioEpic,
  StudioEvidence,
  StudioStory,
} from "@codefactory/contracts";
import { stableId } from "./ids";
import type { BreakdownAnswer, MapAnswer } from "./synth-prompts";

/**
 * A synthesis's answer as a proposed map, and that map as changes against the current one. Ids
 * are stable: an item the panel kept has its id, a new one gets a fresh id. Nothing is ever
 * deleted by a synthesis, and an item the person decided on is only ever proposed an edit.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** True when the person decided on the story, or added it: it is theirs. */
export const decided = (s: StudioStory) => s.status !== "proposed" || s.fromBrainstorm;

/** Turned down as built: the person said no, or the vision check found it short. */
export const heldBack = (c: StudioCapability) =>
  c.confirmed === "no" || (c.builtCheck?.verdict === "short" && c.confirmed !== "yes");

const BUILT_RANK = { missing: 0, partial: 1, built: 2 } as const;
/**
 * Whether a capability the vision check or the person held back keeps its state against a read
 * that says it is further built.
 */
export const keepsState = (prev: StudioCapability, next: StudioCapability["state"]) =>
  heldBack(prev) && BUILT_RANK[next] > BUILT_RANK[prev.state];

/** The map the panel settled, with ids kept for what was already there. */
export function proposeMap(
  current: StudioDomain[],
  answer: MapAnswer,
  focus: boolean,
): StudioDomain[] {
  const caps = new Map(current.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  const byName = new Map(current.flatMap((d) => d.capabilities.map((c) => [key(c.name), c])));
  const domains = new Map(current.map((d) => [key(d.name), d]));
  const used = new Set<string>();
  const taken = new Set([...current.map((d) => d.id), ...caps.keys()]);
  const out: StudioDomain[] = answer.domains.map((d) => {
    const was = domains.get(key(d.name));
    const domainId = was?.id ?? stableId("dom", d.name, taken);
    const capabilities: StudioCapability[] = [];
    for (const c of d.capabilities) {
      const prev = (c.id && caps.get(c.id)) || byName.get(key(c.name));
      if (prev && used.has(prev.id)) continue;
      if (prev) used.add(prev.id);
      for (const m of c.mergeIds) used.add(m);
      capabilities.push({
        id: prev?.id ?? stableId("cap", `${d.name} ${c.name}`, taken),
        // What is on the map keeps its words: a run finds gaps, it doesn't reword.
        name: prev?.name ?? c.name,
        summary: prev?.summary || c.summary,
        // A "built" the vision check or the person turned down stays as it was.
        ...(prev && keepsState(prev, c.state)
          ? { state: prev.state, gap: prev.gap }
          : { state: c.state, gap: c.state === "built" ? null : c.gap }),
        target: prev?.target ?? "",
        builtCheck: prev?.builtCheck ?? null,
        confirmed: prev?.confirmed ?? null,
        newInApp: prev?.newInApp ?? false,
        scope: prev?.scope ?? null,
        epics: prev?.epics ?? [],
        decision: prev?.decision ?? null,
        evidence: [...new Set([...(prev?.evidence ?? []), ...c.evidence])].slice(0, 200),
      });
    }
    return {
      id: domainId,
      name: d.name,
      summary: d.summary || (was?.summary ?? ""),
      capabilities,
    };
  });
  // What the panel left out stays: a synthesis never deletes.
  for (const d of current) {
    const left = d.capabilities.filter((c) => !used.has(c.id));
    if (left.length === 0) continue;
    const into = out.find((x) => key(x.name) === key(d.name));
    if (into) into.capabilities.push(...left);
    else if (!focus || left.length > 0) out.push({ ...d, capabilities: left });
  }
  return out;
}

/** The merges the panel asked for: target id → ids folded into it (all already on the map). */
export function mergesOf(current: StudioDomain[], answer: MapAnswer, proposed: StudioDomain[]) {
  const onMap = new Set(current.flatMap((d) => d.capabilities.map((c) => c.id)));
  const out = new Map<string, string[]>();
  for (const d of answer.domains)
    for (const c of d.capabilities) {
      const target = proposed
        .flatMap((x) => x.capabilities)
        .find((x) => key(x.name) === key(c.name));
      const ids = c.mergeIds.filter((m) => onMap.has(m) && m !== target?.id);
      if (target && onMap.has(target.id) && ids.length) out.set(target.id, ids);
    }
  return out;
}

function newStory(
  s: BreakdownAnswer["epics"][number]["stories"][number],
  id?: string,
): StudioStory {
  return {
    id: id ?? randomUUID(),
    title: s.title,
    summary: s.summary,
    acceptanceCriteria: s.acceptanceCriteria,
    status: "proposed",
    issue: null,
    handedAt: null,
    jira: null,
    factoryItemId: null,
    fromBrainstorm: false,
    kind: "story" as const,
    evidence: s.evidence.slice(0, 40),
  };
}

/** The capability's epics after its breakdown: kept ids keep their decided stories. */
export function breakdownEpics(cap: StudioCapability, answer: BreakdownAnswer): StudioEpic[] {
  const epics = new Map(cap.epics.map((e) => [e.id, e]));
  const used = new Set<string>();
  const out: StudioEpic[] = answer.epics.map((e) => {
    const prev = (e.id && epics.get(e.id)) || cap.epics.find((x) => key(x.title) === key(e.title));
    if (prev) used.add(prev.id);
    const stories = new Map((prev?.stories ?? []).map((s) => [s.id, s]));
    const seen = new Set<string>();
    const next: StudioStory[] = e.stories.map((s) => {
      const was =
        (s.id && stories.get(s.id)) || prev?.stories.find((x) => key(x.title) === key(s.title));
      if (was) seen.add(was.id);
      if (was && decided(was)) return was;
      return newStory(s, was?.id);
    });
    for (const s of prev?.stories ?? []) if (!seen.has(s.id)) next.push(s);
    return {
      id: prev?.id ?? randomUUID(),
      title: e.title,
      summary: e.summary,
      source: e.source,
      stories: next,
      jira: prev?.jira ?? null,
      review: prev?.review ?? null,
      decision: prev?.decision ?? null,
    };
  });
  for (const e of cap.epics) if (!used.has(e.id)) out.push(e);
  return out;
}

export const storyText = (s: StudioStory) =>
  [s.title, s.summary, ...s.acceptanceCriteria.map((c) => `- ${c}`)].filter(Boolean).join("\n");
const STATE_WORD = { built: "built", partial: "partly built", missing: "not started" } as const;

export const capText = (c: StudioCapability) =>
  [
    `${c.name} (${STATE_WORD[c.state]})`,
    c.summary,
    c.gap ? `Gap (${c.gap.impact} impact): ${c.gap.line}` : "",
  ]
    .filter(Boolean)
    .join("\n");

/** A change with nothing filled in but its kind, where it lands and its title. */
export const blankChange = (
  runId: string,
  op: StudioChange["op"],
  domain: string,
  title: string,
): StudioChange => ({
  id: randomUUID(),
  runId,
  op,
  domain,
  capabilityId: null,
  epicId: null,
  storyId: null,
  title,
  before: null,
  after: null,
  why: "",
  capability: null,
  epic: null,
  story: null,
  fields: null,
  mergeIds: [],
  sides: [],
  positions: [],
  risk: null,
  asks: [],
  evidence: [],
  debate: [],
  status: "pending",
  resolution: null,
  edited: false,
  original: null,
  rework: null,
  parity: null,
  settles: [],
  value: null,
});

/** The proposed map as changes to review, each naming the debate turns behind it. */
export function diffMap(
  current: StudioDomain[],
  proposed: StudioDomain[],
  ctx: {
    runId: string;
    merges: Map<string, string[]>;
    conflicts: MapAnswer["conflicts"];
    /** Debate turns by capability id (the map's turns under `map`). */
    turns: (capabilityId: string) => string[];
  },
): StudioChange[] {
  const caps = new Map(current.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  const out: StudioChange[] = [];
  const base = (op: StudioChange["op"], domain: string, title: string) =>
    blankChange(ctx.runId, op, domain, title);
  for (const d of proposed)
    for (const c of d.capabilities) {
      const was = caps.get(c.id);
      // Each change says why in its own words; the panel's summary of the whole run is shown once
      // above the review, not copied onto every change.
      const debate = ctx.turns(c.id).slice(0, 12);
      const closes = c.gap?.line ? `Closes the gap: ${c.gap.line}` : "";
      if (!was) {
        out.push(
          ...splitNewCapability({
            ...base("add-capability", d.name, `Add capability ${c.name} to ${d.name}`),
            capabilityId: c.id,
            capability: c,
            after: capText(c),
            why: c.gap?.line ?? "",
            evidence: c.evidence.slice(0, 40),
            debate,
          }),
        );
        continue;
      }
      const fields: NonNullable<StudioChange["fields"]> = {};
      if (c.name !== was.name) fields.name = c.name;
      if (c.summary !== was.summary && c.summary) fields.summary = c.summary;
      if (c.state !== was.state) fields.state = c.state;
      if ((c.gap?.line ?? null) !== (was.gap?.line ?? null) || c.gap?.impact !== was.gap?.impact)
        fields.gap = c.gap;
      const before = capText(was);
      const after = capText({
        ...was,
        ...fields,
        gap: fields.gap === undefined ? was.gap : fields.gap,
      });
      // A change that leaves the text as it was changes nothing the person would see.
      if (Object.keys(fields).length > 0 && before !== after) {
        const why = [
          fields.name ? `Renamed from "${was.name}"` : "",
          fields.state ? `Now ${STATE_WORD[fields.state]}, was ${STATE_WORD[was.state]}` : "",
          fields.gap?.line && fields.gap.line !== was.gap?.line ? `Gap: ${fields.gap.line}` : "",
          fields.summary && !fields.name && !fields.state
            ? "The findings describe it differently"
            : "",
        ]
          .filter(Boolean)
          .join(". ");
        out.push({
          ...base("edit-capability", d.name, `Update capability ${was.name}`),
          capabilityId: c.id,
          fields,
          before,
          after,
          why,
          evidence: c.evidence.filter((e) => !was.evidence.includes(e)).slice(0, 40),
          debate,
        });
      }
      const merged = ctx.merges.get(c.id);
      if (merged?.length) {
        const names = merged.map((m) => caps.get(m)?.name ?? m);
        out.push({
          ...base("merge-capabilities", d.name, `Merge ${names.join(", ")} into ${c.name}`),
          capabilityId: c.id,
          mergeIds: merged,
          why: `${names.join(", ")} ${merged.length === 1 ? "describes" : "describe"} the same thing as ${c.name}`,
          debate,
        });
      }
      const epics = new Map(was.epics.map((e) => [e.id, e]));
      // A capability the code fully does gets no new work.
      for (const e of c.state === "built" ? [] : c.epics) {
        const prev = epics.get(e.id);
        if (!prev) {
          out.push({
            ...base("add-epic", d.name, `Add epic ${e.title} to ${c.name}`),
            capabilityId: c.id,
            epicId: e.id,
            epic: e,
            after: [e.title, e.summary, ...e.stories.map((s) => `- ${s.title}`)]
              .filter(Boolean)
              .join("\n"),
            why: closes,
            evidence: e.stories.flatMap((s) => s.evidence).slice(0, 40),
            debate,
          });
          continue;
        }
        const stories = new Map(prev.stories.map((s) => [s.id, s]));
        for (const s of e.stories) {
          const old = stories.get(s.id);
          if (!old) {
            out.push({
              ...base("add-story", d.name, `Add story ${s.title} to ${e.title}`),
              capabilityId: c.id,
              epicId: e.id,
              storyId: s.id,
              story: s,
              after: storyText(s),
              why: closes,
              evidence: s.evidence,
              debate,
            });
          } else if (storyText(old) !== storyText(s)) {
            out.push({
              ...base("edit-story", d.name, `Reword story ${old.title}`),
              capabilityId: c.id,
              epicId: e.id,
              storyId: s.id,
              story: s,
              before: storyText(old),
              after: storyText(s),
              why: decided(old)
                ? "You decided on this story, so it only changes if you accept."
                : "",
              evidence: s.evidence,
              debate,
            });
          }
        }
      }
    }
  for (const k of ctx.conflicts) {
    const domain =
      proposed.find((d) => d.capabilities.some((c) => c.id === k.capabilityId))?.name ?? "";
    out.push({
      ...base("conflict", domain, k.title),
      capabilityId: k.capabilityId,
      sides: k.sides,
      evidence: k.sides.map((s) => s.evidenceId),
      why: "Two sources disagree. Pick the one to go with; the next synthesis follows it.",
      debate: k.capabilityId ? ctx.turns(k.capabilityId).slice(0, 12) : [],
    });
  }
  return out;
}

/**
 * A new capability as two kinds of decision: the capability itself (is it part of the product?),
 * and each epic that closes its gap as its own change. The epic's change carries the capability,
 * so accepting the work also puts the capability on the map. Ids derive from the first change's,
 * so splitting an older stored change again gives the same ids.
 */
export function splitNewCapability(change: StudioChange): StudioChange[] {
  const cap = change.capability;
  if (change.op !== "add-capability" || !cap || cap.epics.length === 0) return [change];
  const bare = { ...cap, epics: [] };
  // What the code already does only confirms the map: it never becomes backlog work.
  if (cap.state === "built") return [{ ...change, capability: bare }];
  const closes = cap.gap?.line ? `Closes the gap: ${cap.gap.line}` : "";
  return [
    { ...change, capability: bare },
    ...cap.epics.map((e) => ({
      ...change,
      id: `${change.id}:${e.id}`.slice(0, 200),
      op: "add-epic" as const,
      title: `Add epic ${e.title} to ${cap.name}`,
      epicId: e.id,
      epic: e,
      capability: bare,
      before: null,
      after: [e.title, e.summary, ...e.stories.map((s) => `- ${s.title}`)]
        .filter(Boolean)
        .join("\n"),
      why: closes,
      evidence: e.stories.flatMap((s) => s.evidence).slice(0, 40),
    })),
  ];
}

export { applyChange, BUG_EPIC } from "./apply-change";

/** Evidence tagged to the capabilities that cite it. */
export function tagEvidence(evidence: StudioEvidence[], domains: StudioDomain[]): StudioEvidence[] {
  const owner = new Map<string, string>();
  for (const d of domains)
    for (const c of d.capabilities) for (const e of c.evidence) owner.set(e, c.id);
  return evidence.map((e) =>
    owner.has(e.id) ? { ...e, capabilityId: owner.get(e.id) ?? null } : e,
  );
}

/** How many of each level a backlog holds. */
export function countBacklog(domains: StudioDomain[]) {
  let capabilities = 0;
  let epics = 0;
  let stories = 0;
  for (const d of domains)
    for (const c of d.capabilities) {
      capabilities++;
      for (const e of c.epics) {
        epics++;
        stories += e.stories.length;
      }
    }
  return { domains: domains.length, capabilities, epics, stories };
}
