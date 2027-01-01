import { z } from "zod";
import { askJson } from "./ask";
import type { CodeSnippet, CodeUnit } from "./code-index";
import {
  foundAt,
  type NewAppSearch,
  pointCode,
  searchNewApp,
  searchOldApp,
} from "./new-app-search";
import { isThrottle } from "./parity-pace";
import type { StudioService } from "./studio-service";

/**
 * The confirming search for one part of a compare: each point read as missing or as different gets
 * a search of the whole new app, each read as only in the new app one of the whole old app. A point
 * confirmed before keeps its saved answer and a point the search found nothing for is settled
 * without asking; the rest are asked about in groups of three, one call per group, so each point
 * gets enough code to be settled. There is no further round: what a group's call settles stands.
 */

export interface Point {
  /** "new": the old app does it, look in the new app; "old": the other way round. */
  look: "new" | "old";
  subject: string;
  says: string;
  /** Names the other app may use for it, searched after its own words. */
  terms?: string[];
}

/** Points asked about in one call. */
export const GROUP = 3;
/** Code shown for one point, and for all of a group's points in its call. */
const PER_POINT = 8;
const ALL_CHARS = 90_000;

const Batch = z.object({
  items: z
    .array(
      z.object({
        n: z.coerce.number().int().catch(-1),
        found: z.boolean().catch(false),
        same: z.boolean().catch(false),
        at: z.string().nullable().catch(null),
        says: z.string().catch(""),
      }),
    )
    .catch([]),
});

const SYSTEM =
  "You check, for several points where an old app and its new version seemed to differ, whether the other app does the same job after all, from code a search found. Answer with one JSON object and nothing else.";

/**
 * Each point's answer, in order: what the search found, or null when it couldn't be settled. A
 * throttled call is told by `throttled`, so the caller can ask the part again.
 */
export async function confirmPoints(
  studio: StudioService,
  projectId: string,
  roots: { current: string; legacy: string },
  units: CodeUnit[],
  points: Point[],
  fresh: boolean,
  /** The capability's own modules, searched first (`searchScope`). */
  prefer: string[] = [],
): Promise<{ answers: (NewAppSearch | null)[]; error: string | null }> {
  const answers: (NewAppSearch | null)[] = points.map(() => null);
  const found: CodeSnippet[][] = [];
  const open: number[] = [];
  for (const [k, p] of points.entries()) {
    const root = p.look === "new" ? roots.current : roots.legacy;
    const newApp = p.look === "new";
    const code = await pointCode(root, newApp ? units : [], p, newApp, newApp ? prefer : []);
    found[k] = code;
    if (code.length === 0) {
      answers[k] = { found: false, same: false, at: null, says: "" };
      continue;
    }
    // Confirmed before, one point at a time: that answer stands, with no call.
    if (!fresh) {
      const opts = { savedOnly: true, found: code };
      const saved =
        p.look === "new"
          ? await searchNewApp(studio, projectId, root, units, p, opts)
          : await searchOldApp(studio, projectId, root, p, opts);
      if (saved) {
        answers[k] = saved;
        continue;
      }
    }
    open.push(k);
  }
  if (open.length === 0) return { answers, error: null };
  const groups: number[][] = [];
  for (let i = 0; i < open.length; i += GROUP) groups.push(open.slice(i, i + GROUP));
  // The groups one after another: a throttle stops the rest, and the part is asked again with the
  // groups that finished read from what is saved.
  let error: string | null = null;
  for (const group of groups) {
    const got = await confirmGroup(studio, projectId, points, found, group, fresh);
    if (!got.ok) {
      error = got.error;
      if (isThrottle(got.error)) break;
      continue;
    }
    for (const [k, a] of got.answers) answers[k] = a;
  }
  return { answers, error };
}

/** One group's call: each of its points with the code found for it. */
async function confirmGroup(
  studio: StudioService,
  projectId: string,
  points: Point[],
  found: CodeSnippet[][],
  group: number[],
  fresh: boolean,
): Promise<{ ok: true; answers: Map<number, NewAppSearch> } | { ok: false; error: string }> {
  let chars = 0;
  const shown: CodeSnippet[][] = [];
  const sections = group.map((k, i) => {
    const p = points[k] as Point;
    const code = (found[k] ?? []).slice(0, PER_POINT).filter((s) => {
      if (chars + s.text.length > ALL_CHARS) return false;
      chars += s.text.length;
      return true;
    });
    shown[i] = code;
    return [
      `## Point ${i}`,
      p.look === "new"
        ? `The old app does this: ${p.subject}${p.says ? `: ${p.says}` : ""}. Does the new app?`
        : `The new app does this: ${p.subject}${p.says ? `: ${p.says}` : ""}. Did the old app?`,
      `Code a search of the whole ${p.look === "new" ? "new" : "old"} app found:`,
      ...(code.length ? code.map((s) => `${s.at}\n${s.text}`) : ["(nothing within the room left)"]),
    ].join("\n");
  });
  const asked = await askJson(
    studio,
    projectId,
    "studio.search.points",
    SYSTEM,
    [
      "For each point below, say whether the other app does the same job, going only by the code shown for that point.",
      '"found" is true only when the code plainly does it; "same" is true when it does it with the same outcome for the person, conditions included (doing the job without the old app\'s conditions is not the same). It may do it another way, through another service or endpoint, or in seed data it loads: that counts as found. "at" is "path:line" of a file that does it, one of that point\'s places: a source file, or for the new app its seed data (for example its catalogue of application questions and their options), never a test or a settings file, or null. "says" is one plain sentence on what that app does. Say no number you didn\'t count in the code.',
      "",
      'Answer as {"items": [{"n", "found", "same", "at", "says"}]}, one per point, n as its number.',
      "",
      ...sections,
    ].join("\n"),
    Batch,
    { reuse: true, fresh },
  );
  if (!asked.ok) return { ok: false, error: asked.error };
  const out = new Map<number, NewAppSearch>();
  for (const a of asked.data.items) {
    const k = group[a.n];
    if (k === undefined || out.has(k)) continue;
    out.set(k, {
      found: a.found,
      same: a.found && a.same,
      at: foundAt(shown[a.n] ?? [], a.at),
      says: a.says.trim().slice(0, 1_000),
    });
  }
  return { ok: true, answers: out };
}
