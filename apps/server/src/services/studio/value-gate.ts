import type { StudioChange, StudioUsage } from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { ALREADY_BUILT } from "./coverage";
import { text } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * The value gate at the end of a synthesis: only changes that add something to the product reach
 * Review. Wording-only edits and renames are dropped on sight; then one call asks, for each
 * change left, what it gives the product's users (something they couldn't do, a real gap closed,
 * or a status correction that changes what gets built). A change with no answer is left out, and
 * the answer becomes its one-line reason. Questions for the person (disputes, conflicts) always
 * pass. If the call fails, every change passes, so nothing is lost to an outage.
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

const newWork = (c: StudioChange) => c.op === "add-epic" || c.op === "add-story";

const asks = (c: StudioChange) => c.op === "dispute" || c.op === "conflict";

const Answer = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        value: text(400).nullable().default(null).catch(null),
        built: z.boolean().default(false).catch(false),
      }),
    )
    .default([])
    .catch([]),
});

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
  const prompt = [
    "You are the product owner's gatekeeper. Below are changes a review panel proposes to a product's capability map. Keep only those that add value to the product.",
    "A change adds value when it gives the product's users something they couldn't do or get before, closes a real gap the sources or code show, or corrects a status in a way that changes what gets built.",
    "Leave out moving or regrouping things between areas, renames, rewording, splitting or merging for tidiness, internal bookkeeping, and nice-to-haves no source asks for.",
    `The product's users: ${users.length ? users.join(", ") : "not named; judge for the product's users in general"}.`,
    "",
    "Nothing the code already does may become new work. Where a change adds an epic or a story and the code check's findings listed with it show the code already does that work, mark it built.",
    "",
    'For each change, answer {"id", "value", "built"}: "value" is one plain sentence on what it gives the product, written for the product owner, or null when it adds no value. "built" is true only for an epic or story the listed code findings show is already done.',
    'Answer as {"items": [{"id", "value", "built"}]} covering every change.',
    "",
    "## Changes",
    ...judged.map((c) =>
      [
        `[${c.id}] ${c.title}`,
        c.before ? `Now: ${c.before.slice(0, 600)}` : "",
        c.after ? `Becomes: ${c.after.slice(0, 600)}` : "",
        c.why ? `Proposed because: ${c.why.slice(0, 300)}` : "",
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
  const asked = await askJson(
    studio,
    projectId,
    "studio.value",
    "You judge product value. Answer with one JSON object and nothing else.",
    prompt,
    Answer,
    { onUsage },
  );
  if (!asked.ok) return { changes: kept, leftOut };
  const values = new Map(asked.data.items.map((i) => [i.id, i.value]));
  const built = new Set(asked.data.items.filter((i) => i.built).map((i) => i.id));
  const out = kept.flatMap((c) => {
    if (newWork(c) && built.has(c.id)) {
      leftOut.push({ title: c.title, why: ALREADY_BUILT });
      return [];
    }
    if (asks(c) || !values.has(c.id)) return [c];
    const value = values.get(c.id);
    if (!value) {
      leftOut.push({ title: c.title, why: "No product value" });
      return [];
    }
    return [{ ...c, why: value }];
  });
  return { changes: out, leftOut };
}
