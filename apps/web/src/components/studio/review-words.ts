import type { StudioChange, StudioDoc, StudioGap, StudioGoal } from "@codefactory/contracts";
import { disputed, isFact, pathOf, sided } from "./review-model";

/**
 * How Review words a change for someone seeing it for the first time: what the code does today,
 * what's missing, the panel's suggestion and the matching button, and a small tag for the row.
 * File references are lifted out of the prose and shown under "How this was decided".
 */

export { codeBacked, isFact } from "./review-model";

/** The gap of the capability a change belongs to, from the change or the map. */
export function gapOf(doc: StudioDoc, c: StudioChange): StudioGap | null {
  if (c.capability?.gap) return c.capability.gap;
  for (const d of doc.domains)
    for (const cap of d.capabilities) if (cap.id === c.capabilityId) return cap.gap;
  return null;
}

export type Tone = "done" | "waiting" | "failed" | "accent" | "muted";
export interface Tag {
  label: string;
  tone: Tone;
}

const IMPACT_TONE = { high: "failed", medium: "waiting", low: "muted" } as const;
const cap1 = (s: string) => (s ? s[0]?.toUpperCase() + s.slice(1) : s);

/** The row's tag: how built a capability is, or how much a piece of work matters. */
export function tagOf(doc: StudioDoc, c: StudioChange): Tag | null {
  if (c.op === "add-capability") {
    if (!isFact(doc, c)) return { label: "New", tone: "accent" };
    return c.capability?.state === "built"
      ? { label: "Built", tone: "done" }
      : { label: "Partly built", tone: "waiting" };
  }
  if (c.op === "add-bug")
    return c.parity?.confidence === "low"
      ? { label: "Check", tone: "waiting" }
      : { label: "Bug", tone: "failed" };
  if (c.op === "add-epic" || c.op === "add-story") {
    const gap = gapOf(doc, c);
    return gap ? { label: `${cap1(gap.impact)} impact`, tone: IMPACT_TONE[gap.impact] } : null;
  }
  return null;
}

/** The panel's suggestion for a change: a sentence, and the label of the button that takes it. */
export function suggestionOf(
  doc: StudioDoc,
  c: StudioChange,
): { line: string; action: string } | null {
  if (sided(c) || disputed(doc, c)) return null;
  const cap = pathOf(doc, c).capability || "this capability";
  switch (c.op) {
    case "add-capability":
      return isFact(doc, c)
        ? {
            line: `Keep it on the map as ${c.capability?.state === "built" ? "built" : "partly built"}`,
            action: "Keep",
          }
        : { line: "Add it to the map as something new to build", action: "Add to map" };
    case "add-epic": {
      const n = c.epic?.stories.length ?? 0;
      return {
        line: `Add this work to the backlog${n ? `, as ${n} ${n === 1 ? "story" : "stories"}` : ""} under ${cap}`,
        action: "Add to backlog",
      };
    }
    case "add-story":
      return { line: `Add this story to the backlog under ${cap}`, action: "Add to backlog" };
    case "add-bug":
      return c.parity?.confidence === "low"
        ? {
            line: "Compare both sides, and add it as a bug only if this app really differs",
            action: "Add as bug",
          }
        : { line: "Add the fix to the backlog, tagged Bug", action: "Add to backlog" };
    case "merge-capabilities":
      return { line: "Fold them into one, since they describe the same thing", action: "Merge" };
    default:
      return { line: "Accept the update", action: "Accept" };
  }
}

const FILE =
  /[\w./-]+\.(?:tsx?|jsx?|mjs|cjs|py|java|kt|go|rb|cs|php|swift|rs|sql|ya?ml|json|md)\b(?::\d+)?/g;

/** Text with file references lifted out, and the files it named. */
export function liftFiles(text: string): { text: string; files: string[] } {
  const files = [...new Set(text.match(FILE) ?? [])];
  if (files.length === 0) return { text, files };
  const clean = text
    // "(a.ts, b.ts)" and "in a.ts" go; a bare file in a sentence leaves the sentence readable.
    .replace(/\s*\((?:[^()]*?\.(?:tsx?|jsx?|py|java|kt|go|rb|cs|md|sql)\b[^()]*)\)/g, "")
    .replace(
      /\s+(?:in|at|from)\s+[\w./-]+\.(?:tsx?|jsx?|py|java|kt|go|rb|cs|md|sql)\b(?::\d+)?/g,
      "",
    )
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;])/g, "$1")
    .trim();
  return { text: clean, files };
}

/**
 * A gap line as what exists today and what's missing: "The code covers X, but nothing does Y"
 * splits at the "but". Without one, it is all missing.
 */
export function splitGap(line: string): { today: string | null; missing: string } {
  const m = /^(.+?)[,;]?\s+but\s+(.+)$/i.exec(line);
  if (!m?.[1] || !m[2] || m[1].length < 12) return { today: null, missing: cap1(line) };
  return { today: `${cap1(m[1].trim())}.`.replace(/\.\.$/, "."), missing: cap1(m[2].trim()) };
}

/** Why a gap matters: the goal it holds back, when the panel tied it to one. */
export function whyItMatters(goals: StudioGoal[], gap: StudioGap | null): string | null {
  if (!gap) return null;
  const goal = gap.goalId ? goals.find((g) => g.id === gap.goalId) : null;
  const weight = { high: "a lot", medium: "noticeably", low: "a little" }[gap.impact];
  return goal
    ? `It holds back your goal "${goal.title}" ${weight}.`
    : `The panel judged that it holds the product back ${weight}.`;
}
