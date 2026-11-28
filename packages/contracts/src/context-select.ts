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
 * Documents no keyword matched but whose text is close to the work's (§12.7): the least cosine
 * similarity (the embedding vectors are unit length) that counts, the share of the best document's
 * similarity one must reach to come with it, and the most a brief takes this way. Chosen on a
 * labelled set: related text scores about 0.3 to 0.7 and unrelated text 0.1 to 0.2.
 */
export const CONTEXT_SIMILAR_FLOOR = 0.25;
export const CONTEXT_SIMILAR_RATIO = 0.9;
export const CONTEXT_SIMILAR_MAX = 3;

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
  /**
   * `match`: a keyword or tag is in the work's text. `similar`: none is, but the document's text
   * is close to the work's (`similarity`). `added`: a person put it in this brief
   * (`ContextChoice.include`); nothing in the text brought it.
   */
  reason: z.enum(["always", "match", "similar", "added"]),
  /** The keywords and tags found in the work's text. */
  matched: z.array(z.string()),
  /** How close the document's text is to the work's, 0 to 1; absent when it wasn't measured. */
  similarity: z.number().min(-1).max(1).optional(),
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

/** Two decimals: the last bits of a score differ between machines, and a person reads two. */
const roundSimilarity = (v: number) => Math.round(v * 100) / 100;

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
  reason: "always" | "match" | "similar";
  matched: string[];
  overdue: boolean;
  score: number;
  /** Closeness to the work's text, when measured. */
  similarity: number | undefined;
}

export interface SelectContextOptions {
  now: Date;
  budgetTokens?: number;
  maxDocs?: number;
  maxListed?: number;
  /**
   * How close a document's text is to the work's, as a cosine similarity. Given, the documents no
   * keyword matched but that are close enough also come in, after the keyword matches. Without it
   * only keywords choose (the web mock, and a library the server can't measure).
   */
  similarity?: (doc: ContextDoc) => number;
}

/**
 * Plan a brief's context. `always` documents come first, then matches by how many of their terms
 * the text mentions; a document overdue for review counts half, and among equals the one agents
 * read in full more often wins. Documents for other work types and `manual` ones are left out.
 * With `similarity`, documents without a keyword match follow, the closest first, when they reach
 * `CONTEXT_SIMILAR_FLOOR` and `CONTEXT_SIMILAR_RATIO` of the closest document's similarity (at
 * most `CONTEXT_SIMILAR_MAX`).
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
  const eligible = docs.filter(
    (doc) =>
      doc.meta.inject !== "manual" &&
      !(
        request.workType &&
        doc.meta.workTypes.length > 0 &&
        !doc.meta.workTypes.includes(request.workType)
      ),
  );
  const measure = opts.similarity;
  const similarity = new Map(eligible.map((doc) => [doc.slug, measure ? measure(doc) : undefined]));
  // Only documents nothing else brings in compete to be similar. A document is close enough when
  // it is near the work in absolute terms and near the closest of those, so a text that is far
  // from every document brings in nothing.
  const pool = eligible
    .filter((doc) => doc.meta.inject !== "always" && matchedTerms(doc, haystack).length === 0)
    .map((doc) => ({ doc, value: similarity.get(doc.slug) }))
    .filter((c): c is { doc: ContextDoc; value: number } => c.value !== undefined)
    .sort((a, b) => b.value - a.value);
  const closest = pool[0]?.value ?? 0;
  const similarSlugs = new Set(
    pool
      .filter((c) => c.value >= CONTEXT_SIMILAR_FLOOR && c.value >= closest * CONTEXT_SIMILAR_RATIO)
      .slice(0, CONTEXT_SIMILAR_MAX)
      .map((c) => c.doc.slug),
  );

  const candidates: Candidate[] = [];
  for (const doc of eligible) {
    const matched = matchedTerms(doc, haystack);
    const asSimilar = similarSlugs.has(doc.slug);
    if (doc.meta.inject !== "always" && matched.length === 0 && !asSimilar) continue;
    const overdue = contextFreshness(doc.meta, opts.now) === "overdue";
    const sim = similarity.get(doc.slug);
    candidates.push({
      doc,
      reason: doc.meta.inject === "always" ? "always" : asSimilar ? "similar" : "match",
      matched,
      overdue,
      // Keyword matches count whole terms; a similar document scores below any of them.
      score: asSimilar ? (sim ?? 0) * (overdue ? 0.5 : 1) : matched.length * (overdue ? 0.5 : 1),
      similarity: sim,
    });
  }
  const rank = (c: Candidate) => (c.reason === "always" ? 0 : c.reason === "match" ? 1 : 2);
  candidates.sort(
    (a, b) =>
      rank(a) - rank(b) ||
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
        ...(c.similarity !== undefined ? { similarity: roundSimilarity(c.similarity) } : {}),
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
