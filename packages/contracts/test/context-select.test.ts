import { describe, expect, it } from "vitest";
import {
  CONTEXT_BRIEF_MAX_DOCS,
  CONTEXT_BRIEF_TOKENS,
  type ContextDoc,
  ContextDocMeta,
  type ContextDocMetaInit,
  contextDirOf,
  estimateTokens,
  selectContext,
} from "../src";
import { ts } from "./fixtures";

/**
 * Which context documents a brief carries (§12.7): by keyword, within a budget that doesn't grow
 * with the library.
 */

const now = new Date("2026-11-28T10:00:00.000Z");

function doc(slug: string, meta: Partial<ContextDocMetaInit> = {}, pulled = 0): ContextDoc {
  const parsed = ContextDocMeta.parse({ title: slug, summary: `About ${slug}.`, ...meta });
  return {
    slug,
    dir: contextDirOf(slug),
    meta: parsed,
    summary: parsed.summary,
    summaryTokens: estimateTokens(parsed.summary),
    bodyTokens: 900,
    modifiedAt: ts,
    stats: { timesInjected: 0, timesPulled: pulled, lastInjectedAt: null, lastPulledAt: null },
  };
}

const plan = (docs: ContextDoc[], text: string, workType?: "bug" | "feature" | "docs") =>
  selectContext(docs, { text, workType }, { now });

describe("context selection", () => {
  it("carries the documents whose keywords or tags the work mentions, as whole words", () => {
    const docs = [
      doc("security/auth", { keywords: ["auth", "oauth"] }),
      doc("domain/payments", { keywords: ["payment"], tags: ["rate limit"] }),
      doc("domain/settlement", { keywords: ["settlement"] }),
    ];
    const p = plan(docs, "The author asked for rate limits on Payments.");
    // "author" is not "auth"; plurals and case match.
    expect(p.injected.map((d) => d.slug)).toEqual(["domain/payments"]);
    expect(p.injected[0]?.matched).toEqual(["payment", "rate limit"]);
    expect(p.injected[0]?.reason).toBe("match");
    expect(p.more).toBe(2);
    expect(plan(docs, "Fix the OAuth callback").injected.map((d) => d.slug)).toEqual([
      "security/auth",
    ]);
    expect(plan(docs, "Rename a variable")).toMatchObject({ injected: [], listed: [], more: 3 });
  });

  it("puts `always` documents first and leaves `manual` and other work types out", () => {
    const docs = [
      doc("a/matching", { keywords: ["ledger"] }),
      doc("b/always", { inject: "always" }),
      doc("c/manual", { inject: "manual", keywords: ["ledger"] }),
      doc("d/docs-only", { keywords: ["ledger"], workTypes: ["docs"] }),
      doc("e/always-docs", { inject: "always", workTypes: ["docs"] }),
    ];
    const p = plan(docs, "Fix the ledger rounding", "bug");
    expect(p.injected.map((d) => [d.slug, d.reason])).toEqual([
      ["b/always", "always"],
      ["a/matching", "match"],
    ]);
    // Without a work type nothing is filtered by it.
    expect(plan(docs, "Fix the ledger rounding").injected.map((d) => d.slug)).toEqual([
      "b/always",
      "e/always-docs",
      "a/matching",
      "d/docs-only",
    ]);
  });

  it("ranks by matches, counts an overdue document half and prefers the one agents read", () => {
    const stale = { reviewEveryDays: 7, lastReviewedAt: "2026-01-01T00:00:00.000Z" };
    const docs = [
      doc("a/one-term", { keywords: ["loan"] }),
      doc("b/two-terms", { keywords: ["loan", "broker"] }),
      doc("c/two-terms-stale", { keywords: ["loan", "broker"], ...stale }),
      doc("d/one-term-read", { keywords: ["loan"] }, 9),
    ];
    const p = plan(docs, "Broker loan application");
    expect(p.injected.map((d) => d.slug)).toEqual([
      "b/two-terms",
      "d/one-term-read",
      "a/one-term",
      "c/two-terms-stale",
    ]);
    expect(p.injected.map((d) => d.overdue)).toEqual([false, false, false, true]);
  });

  it("costs a brief no more for a library of 500 documents than for a small one", () => {
    const summary = "x".repeat(400);
    const docs = Array.from({ length: 500 }, (_, i) =>
      doc(`area-${i % 20}/doc-${String(i).padStart(3, "0")}`, { keywords: ["loan"], summary }),
    );
    const p = plan(docs, "Loan origination");
    expect(p.tokens).toBeLessThanOrEqual(CONTEXT_BRIEF_TOKENS);
    expect(p.injected.length).toBeLessThanOrEqual(CONTEXT_BRIEF_MAX_DOCS);
    expect(p.injected).toHaveLength(12);
    expect(p.listed).toHaveLength(10);
    expect(p.more).toBe(500 - 12 - 10);
    expect(p.tokens).toBe(p.injected.reduce((n, d) => n + d.tokens, 0));
    // Deterministic: the same library and text give the same plan, whatever order it is read in.
    expect(plan([...docs].reverse(), "Loan origination")).toEqual(p);
  });

  it("names a match without a summary, or one that doesn't fit, instead of dropping it", () => {
    const docs = [
      { ...doc("a/no-summary", { keywords: ["loan"] }), summary: "", summaryTokens: 0 },
      doc("b/huge", { keywords: ["loan"], summary: "y".repeat(600) }),
      doc("c/small", { keywords: ["loan"] }),
    ];
    const p = selectContext(docs, { text: "loan" }, { now, budgetTokens: 100 });
    expect(p.injected.map((d) => d.slug)).toEqual(["c/small"]);
    expect(p.listed.map((d) => d.slug)).toEqual(["a/no-summary", "b/huge"]);
    expect(p.more).toBe(0);
  });
});
