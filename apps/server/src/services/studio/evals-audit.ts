import { join } from "node:path";
import {
  EVAL_CAUSES,
  type EvalCause,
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
import { legacyRoot } from "./legacy-files";
import { readText } from "./material";
import { isProofPath } from "./parity-evidence";
import type { StudioService } from "./studio-service";

/**
 * The compare audited, the way a person checks it by hand: a mix of capabilities (heavy on
 * screens, on rules, on calls to other systems), about ten points of each across the verdicts,
 * each checked against both apps' code with a search of every app and module. The reviewer says
 * whether the compare was right, partly right or wrong, why when wrong, and where it looked. It
 * runs only when the person runs it, on Studio's checking model.
 */

export const AUDIT_CHECK = "audit";
const JOB = "studio.eval.audit";
const PER_CAP = 10;
const OF_EACH_KIND = 2;
const SNIPPETS = 10;

const SAID: Record<StudioParityItem["result"], string> = {
  matches: "Matches: the new app does the same",
  different: "Different: the new app does it differently",
  missing: "Missing: the new app doesn't do it",
  "only-new": "Only in the new app: the old app doesn't do it",
};

const SYSTEM =
  "You audit one verdict of an app-comparison tool against both apps' real code, as an independent reviewer. Answer with one JSON object and nothing else.";

const Audit = z.object({
  verdict: z.enum(["right", "partly", "wrong", "unsure"]).catch("unsure"),
  cause: z.enum(EVAL_CAUSES).nullable().catch(null),
  newAt: z.string().nullable().catch(null),
  oldAt: z.string().nullable().catch(null),
  why: z.string().catch(""),
});

type Point = { p: StudioParity; i: StudioParityItem; replaced: boolean };

export function auditCheck(studio: StudioService, projectId: string): EvalCheck {
  return {
    id: AUDIT_CHECK,
    label: "Gap analysis · Compare audit (second agent)",
    about:
      "Whether the compare's verdicts hold against both apps' code, for a mix of capabilities: right, partly right or wrong, with why and where.",
    sample: (_id, again) => {
      const doc = studio.doc(projectId);
      const project = studio.deps.project(projectId).path;
      const source = doc.sources.find((s) => s.kind === "legacy");
      let old: string | null = null;
      try {
        old = source ? legacyRoot(project, source.path) : null;
      } catch {
        old = null;
      }
      const caps = new Map(
        doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name] as const)),
      );
      const picked = pickPoints(doc, again);
      if (picked.length === 0) return "Nothing compared yet.";
      const units = unitsOf(doc.appProfiles.filter((a) => a.status === "done"));
      return picked.map(({ p, i, replaced }): EvalItem => {
        const cap = caps.get(p.capabilityId) ?? "A capability";
        const said = replaced
          ? "Replaced by another design: the new app does the job its own way"
          : SAID[i.result];
        return {
          id: `${AUDIT_CHECK}:${i.id}`,
          group: cap,
          subject: `${cap}: ${i.subject}`,
          claim: said,
          judge: async () => {
            await new Promise<void>((resolve) => setImmediate(resolve));
            const terms = wordsOf(`${i.subject} ${i.legacySays} ${i.currentSays}`, 12);
            const found: CodeSnippet[] = [
              ...(i.current && isProofPath(i.current.path)
                ? around(project, i.current, "new")
                : []),
              ...(old && i.legacy && isProofPath(i.legacy.path)
                ? around(old, i.legacy, "old")
                : []),
              ...proofOnly(await searchCodeWide(project, units, terms))
                .slice(0, SNIPPETS)
                .map((s) => ({ ...s, at: `new:${s.at}` })),
              ...(old
                ? proofOnly(await searchCodeWide(old, [], terms))
                    .slice(0, SNIPPETS)
                    .map((s) => ({ ...s, at: `old:${s.at}` }))
                : []),
            ];
            if (found.length === 0)
              return {
                verdict: "unsure",
                why: "Searches of both apps found nothing to judge by.",
                unsure: "no-code",
              };
            const asked = await askJson(
              studio,
              projectId,
              JOB,
              SYSTEM,
              [
                `The tool compared an old app with its new one for "${cap}", on: ${i.subject} (${i.kind}).`,
                `Its verdict: ${said}.`,
                `It said the old app: ${i.legacySays || "(nothing)"}${i.legacy ? ` (at ${i.legacy.path}${i.legacy.line ? `:${i.legacy.line}` : ""})` : ""}`,
                `It said the new app: ${i.currentSays || "(nothing)"}${i.current ? ` (at ${i.current.path}${i.current.line ? `:${i.current.line}` : ""})` : ""}`,
                "",
                "Going by both apps' code below (from searches of every app and module, rule bodies included), was the verdict right?",
                '"verdict": "right", "partly" (some of it holds), "wrong", or "unsure" only when the code can\'t settle it.',
                `"cause", when partly or wrong: "narrow-search" (the code that does it is elsewhere than the tool looked, such as another app), "replaced-call" (an old call or integration the new app does through another service or endpoint), "wrong-old-reference" (the tool cited the wrong old code, such as a config file instead of the code that does the work), "weak-evidence" (it rested on a folder, a test or no file), "guessed-count" (it stated a number the code doesn't bear out), "vague" (the point is too vague to check), or "other".`,
                '"newAt" and "oldAt": "path:line" of the code where each app does it, from the places below (without the new: or old: in front), or null. Only code counts as proof: never a config file (such as .properties or .yml), a folder or a test. With no such proof, answer "unsure". "why": one plain sentence a product person understands, no code or file names. Count from the code; say no number you didn\'t count.',
                "",
                'Answer as {"verdict", "cause", "newAt", "oldAt", "why"}.',
                "",
                "## Code (new: is the new app, old: the old app)",
                ...found.map((s) => `${s.at}\n${s.text}`),
              ].join("\n"),
              Audit,
              { reuse: true },
            );
            if (!asked.ok) return null;
            const a = asked.data;
            // Only code the searches found counts as proof: never config, a folder or a test.
            const known = (side: "new" | "old", at: string | null) => {
              const path = at?.trim().replace(/:\d+$/, "");
              return path &&
                isProofPath(path) &&
                found.some((s) => s.at.startsWith(`${side}:${path}:`))
                ? (at?.trim() ?? null)
                : null;
            };
            const newAt = known("new", a.newAt);
            const oldAt = known("old", a.oldAt);
            // A verdict with no code file behind it is unsure, whatever the agent said.
            const proved = Boolean(newAt || oldAt);
            const verdict = proved ? a.verdict : "unsure";
            const wrong = verdict === "wrong" || verdict === "partly";
            return {
              verdict: verdict === "right" ? "right" : wrong ? "wrong" : "unsure",
              partly: verdict === "partly",
              cause: wrong ? (a.cause ?? "other") : null,
              why: proved
                ? plain(a.why)
                : `No code file proves it either way. ${plain(a.why)}`.slice(0, 400),
              unsure: verdict === "unsure" ? "not-settled" : null,
              at: newAt,
              oldAt,
            };
          },
        };
      });
    },
  };
}

/** Capabilities heavy on calls, on screens and on rules, two of each, and ten points of each. */
function pickPoints(doc: StudioDoc, again: Set<string>): Point[] {
  const done = doc.parity.filter((p) => p.status === "done" && p.items.length > 0);
  const share = (p: StudioParity, kinds: StudioParityItem["kind"][], calls = false) =>
    p.items.filter((i) => (calls ? i.contractId !== "" : kinds.includes(i.kind) && !i.contractId))
      .length / p.items.length;
  const kinds: ((p: StudioParity) => number)[] = [
    (p) => share(p, [], true),
    (p) => share(p, ["navigation", "field"]),
    (p) => share(p, ["rule", "validation", "calculation", "edge-case", "error-handling"]),
  ];
  const chosen: StudioParity[] = [];
  for (const score of kinds) {
    const top = done
      .filter((p) => !chosen.includes(p))
      .sort((a, b) => score(b) - score(a))
      .slice(0, 8);
    chosen.push(...shuffle(top).slice(0, OF_EACH_KIND));
  }
  const out: Point[] = [];
  // Those found wrong last time first, wherever they are.
  for (const p of done)
    for (const i of p.items)
      if (again.has(`${AUDIT_CHECK}:${i.id}`))
        out.push({ p, i, replaced: replacedCall(i, replacedContracts(p.items, doc.sameSystems)) });
  for (const p of chosen) {
    const calls = replacedContracts(p.items, doc.sameSystems);
    // Across the verdicts: a few of each, the field items of a replaced call left out.
    const byResult = new Map<string, StudioParityItem[]>();
    for (const i of shuffle(p.items)) {
      if (replacedCall(i, calls) && i.kind !== "contract") continue;
      if (again.has(`${AUDIT_CHECK}:${i.id}`)) continue;
      const k = replacedCall(i, calls) ? "replaced" : i.result;
      byResult.set(k, [...(byResult.get(k) ?? []), i]);
    }
    const lists = [...byResult.values()];
    const mine: StudioParityItem[] = [];
    for (let round = 0; mine.length < PER_CAP && lists.some((l) => l.length > round); round++)
      for (const l of lists) {
        const i = l[round];
        if (i && mine.length < PER_CAP) mine.push(i);
      }
    out.push(...mine.map((i) => ({ p, i, replaced: replacedCall(i, calls) })));
  }
  return out;
}

/** The lines around a place the compare cited, numbered, marked with its app. */
export function around(
  root: string,
  ref: { path: string; line: number | null },
  side: "new" | "old",
): CodeSnippet[] {
  if (ref.path.startsWith("/") || ref.path.split("/").includes("..")) return [];
  const text = readText(join(root, ref.path), 200_000);
  if (!text) return [];
  const lines = text.split("\n");
  const at = (ref.line ?? 1) - 1;
  const from = Math.max(0, at - 15);
  const to = Math.min(lines.length, at + 25);
  return [
    {
      at: `${side}:${ref.path}:${from + 1}`,
      text: lines
        .slice(from, to)
        .map((l, k) => `${from + k + 1}: ${l.slice(0, 240)}`)
        .join("\n"),
    },
  ];
}

/** Search hits in code only: config files and tests prove no behaviour. */
export const proofOnly = (found: CodeSnippet[]) =>
  found.filter((s) => isProofPath(s.at.slice(0, s.at.lastIndexOf(":"))));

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

const ADVICE: Record<EvalCause, (n: number) => string> = {
  "narrow-search": (n) =>
    `Compare: ${n} wrong verdict${n === 1 ? "" : "s"} came from code the compare didn't see, in other apps or modules. Its search for each capability should cover every app, as the Missing search now does.`,
  "replaced-call": (n) =>
    `Compare: ${n} wrong verdict${n === 1 ? "" : "s"} compared an old call or integration the new app does another way. Mark which systems really stay the same under Systems it calls; the rest count as replaced by another design.`,
  "wrong-old-reference": (n) =>
    `Compare: ${n} wrong verdict${n === 1 ? "" : "s"} cited the wrong old code, such as a config file. The compare should be given the old code that does the work, not config files.`,
  "weak-evidence": (n) =>
    `Compare: ${n} wrong verdict${n === 1 ? "" : "s"} rested on a folder, a test or no file. Such points now count as Unsure; Compare again settles the saved ones.`,
  "guessed-count": (n) =>
    `Compare: ${n} wrong verdict${n === 1 ? "" : "s"} stated a number the code doesn't bear out. The compare should count from the code and state no number it didn't count.`,
  vague: (n) =>
    `Compare: ${n} point${n === 1 ? " was" : "s were"} too vague to check. The compare should name one rule or behaviour per point.`,
  other: (n) =>
    `Compare: ${n} wrong verdict${n === 1 ? "" : "s"} for other reasons; see each one's why.`,
};

/** "What to fix" lines from the audit's wrong verdicts, by cause, most common first. */
export function auditAdvice(wrong: { check: string; cause?: EvalCause | null }[]): string[] {
  const count = new Map<EvalCause, number>();
  for (const s of wrong)
    if (s.check === AUDIT_CHECK)
      count.set(s.cause ?? "other", (count.get(s.cause ?? "other") ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => ADVICE[c](n));
}
