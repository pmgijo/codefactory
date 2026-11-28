import { describe, expect, it } from "vitest";
import {
  adjustContextPlan,
  CONTEXT_BRIEF_MAX_DOCS,
  CONTEXT_BRIEF_TOKENS,
  ContextChoice,
  type ContextDoc,
  ContextDocMeta,
  type ContextDocMetaInit,
  contextDirOf,
  estimateTokens,
  StartSessionRequest,
  selectContext,
} from "../src";
import { ts } from "./fixtures";

/** A person's changes to the documents a new session gets (§12.7): shared by server and preview. */

const now = new Date("2026-11-28T10:00:00.000Z");

function doc(slug: string, meta: Partial<ContextDocMetaInit> = {}): ContextDoc {
  const parsed = ContextDocMeta.parse({ title: slug, summary: `About ${slug}.`, ...meta });
  return {
    slug,
    dir: contextDirOf(slug),
    meta: parsed,
    summary: parsed.summary,
    summaryTokens: estimateTokens(parsed.summary),
    bodyTokens: 900,
    modifiedAt: ts,
    stats: { timesInjected: 0, timesPulled: 0, lastInjectedAt: null, lastPulledAt: null },
  };
}

const docs = [
  doc("rules/always", { inject: "always" }),
  doc("domain/loans", { keywords: ["loan"] }),
  doc("domain/fees", { keywords: ["fee"] }),
  doc("domain/audit", { keywords: ["audit"] }),
  doc("process/manual", { inject: "manual" }),
];
const chosen = selectContext(docs, { text: "A loan fee" }, { now });
const slugs = (p: { injected: { slug: string }[] }) => p.injected.map((d) => d.slug);

describe("adjusting the plan for a new session", () => {
  it("leaves the plan as it is without a choice", () => {
    expect(adjustContextPlan(chosen, docs, {}, now)).toEqual(chosen);
    expect(adjustContextPlan(chosen, docs, { exclude: [], include: [] }, now)).toEqual(chosen);
  });

  it("removes a document, and does not name it as further reading either", () => {
    const p = adjustContextPlan(chosen, docs, { exclude: ["domain/fees", "rules/always"] }, now);
    expect(slugs(p)).toEqual(["domain/loans"]);
    expect(p.tokens).toBe(p.injected.reduce((n, d) => n + d.tokens, 0));
    // The library's four other documents less the two left out; the manual one stays findable.
    expect(p.more).toBe(docs.length - 1 - 2);
  });

  it("adds a document the work doesn't mention, marked as added by a person", () => {
    const p = adjustContextPlan(chosen, docs, { include: ["domain/audit", "process/manual"] }, now);
    expect(slugs(p)).toEqual([...slugs(chosen), "domain/audit", "process/manual"]);
    const added = p.injected.find((d) => d.slug === "domain/audit");
    expect(added).toMatchObject({ reason: "added", matched: [] });
    expect(p.more).toBe(0);
  });

  it("ignores what can't be added: a repeat, an unknown slug, no summary, or what was removed", () => {
    const bare = { ...doc("domain/bare"), summary: "", summaryTokens: 0 };
    const p = adjustContextPlan(
      chosen,
      [...docs, bare],
      {
        include: ["domain/loans", "nope/missing", "domain/bare", "domain/audit"],
        exclude: ["domain/audit"],
      },
      now,
    );
    expect(slugs(p)).toEqual(slugs(chosen));
  });

  it("never grows a brief past its limits, however many are added", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      doc(`area/doc-${String(i).padStart(2, "0")}`),
    );
    const empty = selectContext(many, { text: "nothing here" }, { now });
    const p = adjustContextPlan(empty, many, { include: many.map((d) => d.slug) }, now);
    expect(p.injected).toHaveLength(CONTEXT_BRIEF_MAX_DOCS);
    expect(p.tokens).toBeLessThanOrEqual(CONTEXT_BRIEF_TOKENS);
    const big = many.map((d) => ({ ...d, summary: "x".repeat(2_000), summaryTokens: 500 }));
    const q = adjustContextPlan(empty, big, { include: big.map((d) => d.slug) }, now);
    expect(q.tokens).toBeLessThanOrEqual(CONTEXT_BRIEF_TOKENS);
  });

  it("is the same on the server and in the preview, and rejects what isn't a slug", () => {
    expect(ContextChoice.parse({})).toEqual({ exclude: [], include: [] });
    expect(ContextChoice.safeParse({ include: ["../../etc/passwd"] }).success).toBe(false);
    const request = StartSessionRequest.parse({
      projectId: "p1",
      input: { text: "x" },
      context: { exclude: ["domain/fees"] },
    });
    expect(request.context).toEqual({ exclude: ["domain/fees"], include: [] });
  });
});
