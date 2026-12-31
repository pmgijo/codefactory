import {
  replacedCall,
  replacedContracts,
  type StudioDoc,
  type StudioParity,
  type StudioParityItem,
} from "@codefactory/contracts";
import { z } from "zod";
import type { EvalCheck, EvalItem } from "../evals/evals-service";
import { askJson } from "./ask";
import { type CodeSnippet, searchCodeWide, unitsOf, wordsOf } from "./code-index";
import type { StudioService } from "./studio-service";

/**
 * The compare's verdicts checked again: points it called missing, and old calls it counts as
 * replaced by another design, from many capabilities. A search of every module of the new app
 * (not only those the compare looked in) finds the code, and an agent says whether the new app
 * does it, does part of it, or doesn't, with where. It runs only when the person runs the evals.
 */

export const MISSING_CHECK = "missing";
const JOB = "studio.eval.missing";
const SNIPPETS = 14;

const SYSTEM =
  "You check whether a new app does something, from code a search of the whole app found, as an independent reviewer. Answer with one JSON object and nothing else.";

const Found = z.object({
  found: z.enum(["found", "partly", "not-found"]).catch("not-found"),
  at: z.string().nullable().catch(null),
  why: z.string().catch(""),
});

type Point = { p: StudioParity; i: StudioParityItem; replaced: boolean };

export function missingCheck(studio: StudioService, projectId: string): EvalCheck {
  return {
    id: MISSING_CHECK,
    label: "Missing points",
    about:
      "Whether what the compare called missing is really missing from the new app, and whether old calls counted as replaced by another design are done another way.",
    sample: (_id, again, fresh) => {
      const doc = studio.doc(projectId);
      const points = pointsOf(doc);
      if (points.length === 0) return "No missing points or replaced calls yet.";
      const names = new Map(
        doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name] as const)),
      );
      const root = studio.deps.project(projectId).path;
      const units = unitsOf(doc.appProfiles.filter((a) => a.status === "done"));
      return spread(points, again, fresh).map(({ p, i, replaced }) => {
        const cap = names.get(p.capabilityId) ?? "A capability";
        const id = `${MISSING_CHECK}:${i.id}`;
        const what = replaced
          ? `${cap}: the old app calls ${i.system || "another system"} (${i.legacySays || i.subject})`
          : `${cap}: ${i.subject}`;
        const claim = replaced
          ? "Replaced by another design: the new app does this job its own way"
          : "The new app doesn't do it";
        const judge: EvalItem["judge"] = async () => {
          await new Promise<void>((resolve) => setImmediate(resolve));
          const terms = wordsOf(`${i.subject} ${i.legacySays} ${cap}`, 12);
          const found: CodeSnippet[] = (await searchCodeWide(root, units, terms)).slice(
            0,
            SNIPPETS,
          );
          if (found.length === 0)
            return {
              verdict: "unsure",
              why: "A search of the whole new app found nothing to judge by.",
              unsure: "no-code",
            };
          const asked = await askJson(
            studio,
            projectId,
            JOB,
            SYSTEM,
            [
              replaced
                ? `The old app, for "${cap}", calls another system: ${i.legacySays || i.subject}. The new app doesn't make that call. Does the new app do the same job another way, such as through its own endpoint or service?`
                : `The old app, for "${cap}", does this: ${i.subject}${i.legacySays ? `: ${i.legacySays}` : ""}. Does the new app do it?`,
              'Answer "found" when the code plainly does it, "partly" when it does some of it or without the old app\'s conditions, and "not-found" when the code below doesn\'t do it.',
              '"at" is "path:line" of where it does it, one of the places below, or null. "why" is one plain sentence a product person understands: no code, file names or identifiers.',
              "",
              'Answer as {"found", "at", "why"}.',
              "",
              "## Code a search of the whole new app found",
              ...found.map((s) => `${s.at}\n${s.text}`),
            ].join("\n"),
            Found,
            { reuse: true },
          );
          if (!asked.ok) return null;
          const a = asked.data;
          // Only a place the search found counts as evidence, so a made-up path never shows.
          const files = new Set(found.map((s) => s.at.slice(0, s.at.lastIndexOf(":"))));
          const at = a.at?.trim();
          const path = at?.replace(/:\d+$/, "");
          const verdict = replaced
            ? a.found === "found"
              ? "right"
              : a.found === "not-found"
                ? "wrong"
                : "unsure"
            : a.found === "not-found"
              ? "right"
              : "wrong";
          return {
            verdict,
            why: plain(a.why),
            unsure: verdict === "unsure" ? "not-settled" : null,
            at: path && files.has(path) ? at : null,
          };
        };
        return { id, subject: what, claim, judge };
      });
    },
  };
}

/** Missing points (not calls) and replaced calls, from compared capabilities. */
function pointsOf(doc: StudioDoc): Point[] {
  return doc.parity
    .filter((p) => p.status === "done")
    .flatMap((p) => {
      const calls = replacedContracts(p.items, doc.sameSystems);
      return p.items.flatMap((i): Point[] => {
        // One sample for each replaced call: its point about the call itself.
        if (replacedCall(i, calls)) return i.kind === "contract" ? [{ p, i, replaced: true }] : [];
        return i.result === "missing" && !i.contractId && !i.unsure
          ? [{ p, i, replaced: false }]
          : [];
      });
    });
}

/** Those asked for again first, then one at random from each capability in turn, `fresh` in all. */
function spread(all: Point[], again: Set<string>, fresh: number): Point[] {
  const idOf = (x: Point) => `${MISSING_CHECK}:${x.i.id}`;
  const first = all.filter((x) => again.has(idOf(x)));
  const byCap = new Map<string, Point[]>();
  for (const x of all) {
    if (again.has(idOf(x))) continue;
    byCap.set(x.p.capabilityId, [...(byCap.get(x.p.capabilityId) ?? []), x]);
  }
  const groups = shuffle([...byCap.values()].map(shuffle));
  const out: Point[] = [];
  // Missing points and replaced calls both, so each verdict is checked.
  for (let round = 0; out.length < fresh && groups.some((g) => g.length > round); round++)
    for (const g of groups) {
      const x = g[round];
      if (x && out.length < fresh) out.push(x);
    }
  return [...first, ...out];
}

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const plain = (text: string) =>
  text
    .replace(/`[^`]*`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);

/**
 * Lines for the "What to fix" list from the wrong results of this check, worked out without an
 * agent: what the compare tends to miss, in numbers.
 */
export function missingAdvice(wrong: { check: string; claim: string }[]): string[] {
  const mine = wrong.filter((s) => s.check === MISSING_CHECK);
  const called = mine.filter((s) => s.claim.startsWith("The new app doesn't")).length;
  const replaced = mine.length - called;
  const out: string[] = [];
  if (called > 0)
    out.push(
      `Compare: ${called} point${called === 1 ? "" : "s"} it called missing ${called === 1 ? "was" : "were"} found in the new app by a search of every module. The compare sees too little of the new app's code: widen its search beyond the few modules named like the capability.`,
    );
  if (replaced > 0)
    out.push(
      `Compare: ${replaced} old call${replaced === 1 ? "" : "s"} counted as replaced by another design ${replaced === 1 ? "has" : "have"} no stand-in in the new app. Mark ${replaced === 1 ? "its system" : "those systems"} as staying the same under Systems it calls, so ${replaced === 1 ? "it counts" : "they count"} as gaps.`,
    );
  return out;
}
