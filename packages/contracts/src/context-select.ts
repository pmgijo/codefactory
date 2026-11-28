import { z } from "zod";
import { type ContextDoc, ContextSlug, contextFreshness } from "./context";
import { WorkType } from "./factory-pipeline";

/**
 * Which context documents a brief carries (§12.7). Pure and deterministic: the same library and
 * the same work text always give the same plan, so a person can see why a document was or wasn't
 * sent. The cost of a brief is capped (`CONTEXT_BRIEF_TOKENS`, `CONTEXT_BRIEF_MAX_DOCS`) whatever
 * the size of the library; a larger library only makes the choice more precise.
 */

/** Most summary tokens a brief carries. */
export const CONTEXT_BRIEF_TOKENS = 1_200;
/** Most summaries a brief carries. */
export const CONTEXT_BRIEF_MAX_DOCS = 12;
/** Most further matches a brief names by title, for the agent to read on demand. */
export const CONTEXT_BRIEF_LISTED = 10;

/**
 * What a person changed in the documents a new session would get (§12.7): documents taken out of
 * the plan, and documents added to it. Sent with the start request, and applied the same way by
 * the server and by the composer's preview (`adjustContextPlan`).
 */
export const ContextChoice = z.object({
  /** Slugs the selector chose that the person removed. */
  exclude: z.array(ContextSlug).max(100).default([]),
  /** Slugs the person added whether or not the work mentions them. */
  include: z.array(ContextSlug).max(100).default([]),
});
export type ContextChoice = z.infer<typeof ContextChoice>;
export type ContextChoiceInit = z.input<typeof ContextChoice>;

/** `POST /api/projects/:id/context/plan`: the work a brief would be written for. */
export const ContextPlanRequest = z.object({
  /** The work's text: an issue's title and body, a task description. */
  text: z.string().max(20_000),
  workType: WorkType.nullable().optional(),
  /** A person's changes to the choice, as a new session's composer previews them. */
  choice: ContextChoice.optional(),
});
export type ContextPlanRequest = z.infer<typeof ContextPlanRequest>;

/** A document whose summary goes into the brief, and why. */
export const ContextPlanEntry = z.object({
  slug: ContextSlug,
  title: z.string(),
  summary: z.string(),
  tokens: z.int().nonnegative(),
  /** `added`: a person put it in this brief (`ContextChoice.include`); no keyword brought it. */
  reason: z.enum(["always", "match", "added"]),
  /** The keywords and tags found in the work's text. */
  matched: z.array(z.string()),
  /** Its review is overdue: the brief says so next to it. */
  overdue: z.boolean(),
});
export type ContextPlanEntry = z.infer<typeof ContextPlanEntry>;

export const ContextPlan = z.object({
  injected: z.array(ContextPlanEntry),
  /** Matches that didn't fit: named in the brief, read with `get_context`. */
  listed: z.array(z.object({ slug: ContextSlug, title: z.string() })),
  /** Documents in the library the brief doesn't mention. */
  more: z.int().nonnegative(),
  /** Summary tokens of `injected`. */
  tokens: z.int().nonnegative(),
});
export type ContextPlan = z.infer<typeof ContextPlan>;

/** The plan for a piece of work, with the size of the library it was chosen from. */
export const ContextPlanResponse = z.object({
  plan: ContextPlan,
  /** Usable documents in the library. */
  total: z.int().nonnegative(),
});
export type ContextPlanResponse = z.infer<typeof ContextPlanResponse>;

/** Lowercase words separated by single spaces, with a space at both ends. */
function words(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

/**
 * Whether `term` appears in `haystack` (from `words`) as whole words, also in the plural:
 * `payment` finds "payments", `rate limit` finds "rate limits", but `auth` doesn't find "author".
 */
function mentions(haystack: string, term: string): boolean {
  const t = words(term).trimEnd();
  if (t.length < 3) return false;
  return ["", "s", "es"].some((suffix) => haystack.includes(`${t}${suffix} `));
}

/** The document's keywords and tags found in the text, each once, in the document's order. */
export function matchedTerms(doc: Pick<ContextDoc, "meta">, haystack: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const term of [...doc.meta.keywords, ...doc.meta.tags]) {
    const key = term.toLowerCase();
    if (seen.has(key) || !mentions(haystack, term)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

interface Candidate {
  doc: ContextDoc;
  reason: "always" | "match";
  matched: string[];
  overdue: boolean;
  score: number;
}

export interface SelectContextOptions {
  now: Date;
  budgetTokens?: number;
  maxDocs?: number;
  maxListed?: number;
}

/**
 * Plan a brief's context. `always` documents come first, then matches by how many of their terms
 * the text mentions; a document overdue for review counts half, and among equals the one agents
 * read in full more often wins. Documents for other work types and `manual` ones are left out.
 */
export function selectContext(
  docs: readonly ContextDoc[],
  request: ContextPlanRequest,
  opts: SelectContextOptions,
): ContextPlan {
  const budget = opts.budgetTokens ?? CONTEXT_BRIEF_TOKENS;
  const maxDocs = opts.maxDocs ?? CONTEXT_BRIEF_MAX_DOCS;
  const maxListed = opts.maxListed ?? CONTEXT_BRIEF_LISTED;
  const haystack = words(request.text);
  const candidates: Candidate[] = [];
  for (const doc of docs) {
    const { inject, workTypes } = doc.meta;
    if (inject === "manual") continue;
    if (request.workType && workTypes.length > 0 && !workTypes.includes(request.workType)) continue;
    const matched = matchedTerms(doc, haystack);
    if (inject !== "always" && matched.length === 0) continue;
    const overdue = contextFreshness(doc.meta, opts.now) === "overdue";
    candidates.push({
      doc,
      reason: inject === "always" ? "always" : "match",
      matched,
      overdue,
      score: matched.length * (overdue ? 0.5 : 1),
    });
  }
  candidates.sort(
    (a, b) =>
      Number(b.reason === "always") - Number(a.reason === "always") ||
      b.score - a.score ||
      b.doc.stats.timesPulled - a.doc.stats.timesPulled ||
      a.doc.slug.localeCompare(b.doc.slug),
  );

  const plan: ContextPlan = { injected: [], listed: [], more: 0, tokens: 0 };
  for (const c of candidates) {
    const fits =
      c.doc.summary !== "" &&
      plan.injected.length < maxDocs &&
      plan.tokens + c.doc.summaryTokens <= budget;
    if (fits) {
      plan.injected.push({
        slug: c.doc.slug,
        title: c.doc.meta.title,
        summary: c.doc.summary,
        tokens: c.doc.summaryTokens,
        reason: c.reason,
        matched: c.matched,
        overdue: c.overdue,
      });
      plan.tokens += c.doc.summaryTokens;
    } else if (plan.listed.length < maxListed) {
      plan.listed.push({ slug: c.doc.slug, title: c.doc.meta.title });
    }
  }
  plan.more = docs.length - plan.injected.length - plan.listed.length;
  return plan;
}

/**
 * A plan with a person's choice applied (§12.7). A removed document leaves the plan, and is not
 * named as further reading either. An added document joins as `added`, with no keywords, in the
 * order added, while there is room within the brief's limits; one that is in the plan already,
 * doesn't exist, has no summary to carry or doesn't fit is left out. Pure, so the server and the
 * composer's preview give the same answer.
 */
export function adjustContextPlan(
  plan: ContextPlan,
  docs: readonly ContextDoc[],
  choice: ContextChoiceInit,
  now: Date,
): ContextPlan {
  const exclude = new Set(choice.exclude ?? []);
  const injected = plan.injected.filter((d) => !exclude.has(d.slug));
  const listed = plan.listed.filter((d) => !exclude.has(d.slug));
  let tokens = injected.reduce((n, d) => n + d.tokens, 0);
  for (const slug of choice.include ?? []) {
    if (exclude.has(slug) || injected.some((d) => d.slug === slug)) continue;
    const doc = docs.find((d) => d.slug === slug);
    if (!doc || doc.summary === "") continue;
    if (injected.length >= CONTEXT_BRIEF_MAX_DOCS) break;
    if (tokens + doc.summaryTokens > CONTEXT_BRIEF_TOKENS) continue;
    injected.push({
      slug: doc.slug,
      title: doc.meta.title,
      summary: doc.summary,
      tokens: doc.summaryTokens,
      reason: "added",
      matched: [],
      overdue: contextFreshness(doc.meta, now) === "overdue",
    });
    tokens += doc.summaryTokens;
  }
  const further = listed.filter((d) => !injected.some((i) => i.slug === d.slug));
  const named = injected.length + further.length;
  // Documents the brief neither names nor was told to leave out: an agent can still find them
  // with `list_context`.
  const left = docs.filter((d) => !exclude.has(d.slug)).length - named;
  return { injected, listed: further, more: Math.max(0, left), tokens };
}
