import { randomUUID } from "node:crypto";
import type {
  StudioCapability,
  StudioChange,
  StudioDomain,
  StudioGoal,
  StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { ALREADY_BUILT } from "./coverage";
import { gapWork } from "./facts";
import { text } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * The value gate at the end of a synthesis: only changes that add something to the product reach
 * Review. Wording-only edits and renames are dropped on sight; then one call asks, for each
 * change left, what it gives the product's users (something they couldn't do, a real gap closed,
 * or a status correction that changes what gets built). A change with no answer is left out, and
 * the answer becomes its one-line reason. Questions for the person (disputes, conflicts) always
 * pass. If the call fails, every change passes, so nothing is lost to an outage. A gap the code
 * check confirmed and a vision goal needs closed always keeps a piece of work: the gate reads only
 * titles and short texts, so it may pick between pieces of that work but not turn the goal down.
 */

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);

/** How much two texts share, as a share of the longer one's words. */
export function overlap(a: string, b: string): number {
  const x = words(a);
  const y = new Set(words(b));
  if (x.length === 0 || y.size === 0) return 0;
  return x.filter((w) => y.has(w)).length / Math.max(x.length, y.size);
}

/** Why a change is noise that adds nothing to the product, or null when it may add something. */
export function noiseReason(c: StudioChange): string | null {
  if (c.op === "edit-capability" && c.fields) {
    const keys = Object.keys(c.fields);
    if (keys.length === 1 && keys[0] === "name") return "Rename only";
    if (keys.every((k) => k === "name" || k === "summary")) return "Wording only";
  }
  if (c.op === "edit-story" && c.before && c.after && overlap(c.before, c.after) >= 0.5) {
    return "Wording only";
  }
  return null;
}

/** Changes scored below this stay out of Review, listed on the run. */
export const WORTH_IT = 3;

const newWork = (c: StudioChange) => c.op === "add-epic" || c.op === "add-story";

const asks = (c: StudioChange) => c.op === "dispute" || c.op === "conflict";

const Answer = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        value: text(400).nullable().default(null).catch(null),
        score: z.coerce.number().min(1).max(5).catch(3).default(3),
        built: z.boolean().default(false).catch(false),
      }),
    )
    .default([])
    .catch([]),
});

/** Work made straight from a gap: it comes without acceptance criteria. */
const fromGap = (c: StudioChange) => c.op === "add-epic" && Boolean(c.epicId?.startsWith("gap-"));

/** Such work with what it gives people as its first acceptance criterion, for whoever builds it. */
function withCriterion(c: StudioChange, value: string): StudioChange {
  if (!fromGap(c) || !c.epic) return c;
  const stories = c.epic.stories.map((s) =>
    s.acceptanceCriteria.length ? s : { ...s, acceptanceCriteria: [value] },
  );
  return { ...c, epic: { ...c.epic, stories } };
}

const goalLines = (g: GoalGap | null) =>
  g
    ? [
        `Vision goal it serves: ${g.goal.slice(0, 300)}`,
        `What the code check found missing: ${(g.cap.gap?.line ?? "").slice(0, 600)}`,
      ]
    : [];

/** Changes judged in one request, and requests at the same time. */
const BATCH = 14;
const LANES = 4;

const nameOf = (c: StudioChange) =>
  c.epic?.title ?? c.story?.title ?? c.capability?.name ?? c.title;

const Covered = z.object({
  items: z
    .array(z.object({ id: z.string(), by: z.string() }))
    .default([])
    .catch([]),
});

/**
 * New work that another change in the list does in full, by its id. Several steps of a run propose
 * work, so the same gap can arrive twice in other words. Bugs are never folded away: each is a
 * difference someone checked.
 */
async function findCovered(
  studio: StudioService,
  projectId: string,
  changes: StudioChange[],
  onUsage: (u: StudioUsage) => void,
): Promise<Map<string, StudioChange>> {
  const work = changes.filter((c) => newWork(c) || c.op === "add-capability");
  if (work.length < 2) return new Map();
  // Short ids: an agent copies "W3" without a slip.
  const byId = new Map(work.map((c, i) => [`W${i + 1}`, c]));
  const asked = await askJson(
    studio,
    projectId,
    "studio.covered",
    "You keep a product backlog free of repeats. Answer with one JSON object and nothing else.",
    [
      "Several people proposed the work below, so some of it may be there twice in different words.",
      "Name each piece that another piece already does in full: once that other piece is done, nothing of this one would be left. Work that only touches the same screen, or fixes another part of the same thing, is not a repeat. Of two that say the same, keep the one that says more. When none repeats, the list is empty.",
      'Answer as {"items": [{"id": "the repeated piece", "by": "the piece that does it"}]}.',
      "",
      ...[...byId].map(([id, c]) => {
        const stories = c.epic?.stories.map((s) => s.title).filter((s) => s !== nameOf(c)) ?? [];
        const says = c.epic?.summary || c.capability?.summary || c.after || "";
        return `[${id}] ${nameOf(c)}: ${says.slice(0, 500)}${stories.length ? ` Stories: ${stories.join("; ").slice(0, 500)}` : ""}`;
      }),
    ].join("\n"),
    Covered,
    { onUsage },
  );
  const out = new Map<string, StudioChange>();
  if (!asked.ok) return out;
  for (const { id, by } of asked.data.items) {
    const c = byId.get(id);
    const other = byId.get(by);
    if (c && other && c !== other) out.set(c.id, other);
  }
  return out;
}

/** A gap the code check confirmed that holds back a goal of the vision. */
export interface GoalGap {
  /** The goal, in the vision's words. */
  goal: string;
  area: string;
  cap: StudioCapability;
}

/** Finds a change's confirmed goal gap on the settled map; what the check was unsure of is none. */
export function goalGapsOf(
  proposed: StudioDomain[],
  unsure: Set<string>,
  goals: StudioGoal[],
): (c: StudioChange) => GoalGap | null {
  const title = new Map(goals.map((g) => [g.id, g.title]));
  const gaps = new Map(
    proposed.flatMap((d) =>
      d.capabilities.flatMap((cap): [string, GoalGap][] => {
        const goal = title.get(cap.gap?.goalId ?? "");
        return goal && cap.state !== "built" && !unsure.has(cap.id)
          ? [[cap.id, { goal, area: d.name, cap }]]
          : [];
      }),
    ),
  );
  return (c) => gaps.get(c.capabilityId ?? "") ?? null;
}

/**
 * The work to put back for goal gaps the gate left with none: the best scored piece of each, or,
 * when the gate called every piece built, the gap itself as work, since the code check read the
 * files and those pieces only missed what is lacking.
 */
function keptForGoals(
  dropped: { change: StudioChange; built: boolean; score: number }[],
  kept: StudioChange[],
  goalGap: (c: StudioChange) => GoalGap | null,
): Map<string, StudioChange> {
  const served = new Set(kept.filter(newWork).map((c) => c.capabilityId));
  const back = new Map<string, StudioChange>();
  const best = [...dropped].sort((a, b) => Number(a.built) - Number(b.built) || b.score - a.score);
  for (const d of best) {
    const gap = newWork(d.change) ? goalGap(d.change) : null;
    if (!gap || served.has(gap.cap.id)) continue;
    const { change } = d;
    const work = d.built ? gapWork(change.runId, randomUUID(), gap.area, gap.cap) : change;
    if (!work) continue;
    served.add(gap.cap.id);
    const why = d.built || !change.why ? `The vision asks for it: ${gap.goal}` : change.why;
    back.set(change.id, {
      ...withCriterion(work, gap.goal),
      debate: change.debate,
      why: why.slice(0, 1_000),
      value: WORTH_IT,
    });
  }
  return back;
}

export interface Gated {
  changes: StudioChange[];
  leftOut: { title: string; why: string }[];
}

export async function gateValue(
  studio: StudioService,
  projectId: string,
  changes: StudioChange[],
  users: string[],
  onUsage: (u: StudioUsage) => void,
  /** What the code check found the code already does, by capability id. */
  code: (capabilityId: string | null) => string[] = () => [],
  /** The confirmed goal gap a change's capability has, or null. */
  goalGap: (c: StudioChange) => GoalGap | null = () => null,
): Promise<Gated> {
  const leftOut: Gated["leftOut"] = [];
  const kept: StudioChange[] = [];
  for (const c of changes) {
    const why = asks(c) ? null : noiseReason(c);
    if (why) leftOut.push({ title: c.title, why });
    else kept.push(c);
  }
  const judged = kept.filter((c) => !asks(c));
  if (judged.length === 0) return { changes: kept, leftOut };
  const promptOf = (batch: StudioChange[]) =>
    [
      "You are the product owner's gatekeeper. Below are changes a review panel proposes to a product's capability map. Keep only those that add value to the product.",
      "A change adds value when it gives the product's users something they couldn't do or get before, closes a real gap the sources or code show, or corrects a status in a way that changes what gets built.",
      "Leave out moving or regrouping things between areas, renames, rewording, splitting or merging for tidiness, internal bookkeeping, and nice-to-haves no source asks for.",
      `The product's users: ${users.length ? users.join(", ") : "not named; judge for the product's users in general"}.`,
      "",
      "Nothing the code already does may become new work. Where a change adds an epic or a story and the code check's findings listed with it show the code already does that work, mark it built. What the code check found missing isn't built, whatever else is.",
      "",
      "\"score\" is how much it gives the product's users: 5 when something people came to do is broken or impossible, or a vision goal can't be reached without it; 4 for a clear gain many of them would notice; 3 for a real but smaller gain; 2 for a nice-to-have; 1 for little. Be strict and spread the scores: few changes are a 5.",
      'For each change, answer {"id", "value", "score", "built"}: "value" is one plain sentence on what it gives the product, written for the product owner, or null when it adds no value. "built" is true only for an epic or story the listed code findings show is already done.',
      'Answer as {"items": [{"id", "value", "score", "built"}]} covering every change.',
      "",
      "## Changes",
      ...batch.map((c) =>
        [
          `[${c.id}] ${c.title}`,
          c.before ? `Now: ${c.before.slice(0, 600)}` : "",
          c.after ? `Becomes: ${c.after.slice(0, 600)}` : "",
          c.why ? `Proposed because: ${c.why.slice(0, 300)}` : "",
          ...goalLines(newWork(c) ? goalGap(c) : null),
          newWork(c) && code(c.capabilityId).length
            ? `What the code check found the code already does:\n${code(c.capabilityId)
                .map((l) => `- ${l.slice(0, 300)}`)
                .join("\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      ),
    ].join("\n");
  const items: z.infer<typeof Answer>["items"] = [];
  const batches: StudioChange[][] = [];
  for (let n = 0; n < judged.length; n += BATCH) batches.push(judged.slice(n, n + BATCH));
  let covered = new Map<string, StudioChange>();
  await Promise.all([
    eachLimited(batches, LANES, async (batch) => {
      const asked = await askJson(
        studio,
        projectId,
        "studio.value",
        "You judge product value. Answer with one JSON object and nothing else.",
        promptOf(batch),
        Answer,
        { onUsage },
      );
      if (asked.ok) items.push(...asked.data.items);
    }),
    findCovered(studio, projectId, judged, onUsage).then((found) => {
      covered = found;
    }),
  ]);
  const values = new Map(items.map((i) => [i.id, i.value]));
  const scores = new Map(items.map((i) => [i.id, Math.round(i.score)]));
  const built = new Set(items.filter((i) => i.built).map((i) => i.id));
  const dropped: { change: StudioChange; built: boolean; score: number; why: string }[] = [];
  const passed = kept.flatMap((c) => {
    if (newWork(c) && built.has(c.id)) {
      dropped.push({ change: c, built: true, score: 0, why: ALREADY_BUILT });
      return [];
    }
    if (asks(c) || !values.has(c.id)) return [c];
    const value = values.get(c.id);
    const score = scores.get(c.id) ?? 3;
    if (!value || score < WORTH_IT) {
      const why = value ? "Low value" : "No product value";
      dropped.push({ change: c, built: false, score: value ? score : 0, why });
      return [];
    }
    return [{ ...withCriterion(c, value), why: value, value: score }];
  });
  const back = keptForGoals(dropped, passed, goalGap);
  for (const d of dropped)
    if (d.built || !back.has(d.change.id)) leftOut.push({ title: d.change.title, why: d.why });
  const out = [...passed, ...back.values()];
  // Work another piece already does in full is said once, as long as that piece stays.
  const left = new Set(out.map((c) => c.id));
  const once = out.filter((c) => {
    const by = covered.get(c.id);
    if (!by || !left.has(by.id)) return true;
    left.delete(c.id);
    leftOut.push({ title: c.title, why: `Already part of "${nameOf(by)}"`.slice(0, 300) });
    return false;
  });
  // The most valuable first, so Review leads with what matters.
  once.sort((a, b) => (b.value ?? 6) - (a.value ?? 6));
  return { changes: once, leftOut };
}
