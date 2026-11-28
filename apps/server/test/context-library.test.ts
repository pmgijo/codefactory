import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CDD_DOC,
  CONTEXT_NOW,
  type ContextEnv,
  contextMeta,
  createContextEnv,
} from "./support/context-env";

/**
 * The context library over real files and a real database (§12.7): what is read from
 * `.codefactory/context/`, what is written there, and that nothing reaches outside the folder.
 */

let env: ContextEnv;
beforeEach(() => {
  env = createContextEnv();
});
afterEach(() => env.close());

describe("context library", () => {
  it("is empty without a context folder", () => {
    const { context } = env;
    expect(context.library("p1")).toEqual({ dir: ".codefactory/context", docs: [], errors: [] });
    expect(context.hasAny("p1")).toBe(false);
    expect(context.plan("p1", { text: "kyc" })).toMatchObject({ total: 0 });
  });

  it("reads documents two folders deep and reports the files that aren't one", () => {
    const { context, put } = env;
    put("regulatory/aml-kyc/cdd-requirements.md", CDD_DOC);
    put("overview.md", "---\ntitle: Overview\nsummary: What the system does.\n---\nBody.");
    put("security/Bad Name.md", "---\ntitle: x\n---\n");
    put("security/no-front-matter.md", "Just text.");
    put("a/b/c/too-deep.md", "---\ntitle: x\n---\n");
    put("notes.txt", "ignored");

    const library = context.library("p1");
    expect(library.docs.map((d) => d.slug)).toEqual([
      "overview",
      "regulatory/aml-kyc/cdd-requirements",
    ]);
    expect(library.errors.map((e) => e.path).sort()).toEqual([
      "a/b/c",
      "security/Bad Name.md",
      "security/no-front-matter.md",
    ]);
    expect(library.docs[1]).toMatchObject({
      dir: "regulatory/aml-kyc",
      // No declared summary: the first paragraph of prose, the heading skipped.
      summary: "Customers are verified in four tiers by risk rating.",
      meta: { lastReviewedAt: "2026-01-01T00:00:00.000Z", inject: "match" },
    });
    expect(context.hasAny("p1")).toBe(true);
  });

  it("creates, replaces and deletes a document, refusing what isn't one", () => {
    const { context, read } = env;
    const slug = "domain/credit/lvr-bands";
    const request = {
      slug,
      meta: contextMeta({
        title: "LVR bands",
        summary: "Bands and insurance triggers.",
        keywords: ["lvr"],
      }),
      body: "Above 80% LVR, mortgage insurance applies.",
    };
    expect(context.create("p1", request).doc.slug).toBe(slug);
    expect(read(`${slug}.md`)).toBe(
      "---\ntitle: LVR bands\nsummary: Bands and insurance triggers.\nkeywords:\n  - lvr\n---\n\nAbove 80% LVR, mortgage insurance applies.\n",
    );
    expect(() => context.create("p1", request)).toThrow(/already exists/);
    expect(() => context.put("p1", slug, "no front matter")).toThrow(/front matter/);
    expect(() => context.put("p1", "domain/missing", CDD_DOC)).toThrow(/No context document/);
    expect(context.put("p1", slug, CDD_DOC).doc.meta.title).toBe("CDD requirements");
    context.remove("p1", slug);
    expect(context.library("p1").docs).toEqual([]);
    expect(() => context.get("p1", slug)).toThrow(/No context document/);
  });

  it("marks a document reviewed, keeping comments and keys it doesn't know", () => {
    const { context, put, read } = env;
    put("cdd.md", CDD_DOC);
    expect(context.plan("p1", { text: "KYC onboarding" }).plan.injected[0]?.overdue).toBe(true);
    const reviewed = context.markReviewed("p1", "cdd");
    expect(reviewed.doc.meta.lastReviewedAt).toBe(CONTEXT_NOW.toISOString());
    const text = read("cdd.md");
    expect(text).toContain("# Owned by the compliance team.");
    expect(text).toContain("owner: compliance");
    expect(text).toContain("Enhanced due diligence applies above the third tier.");
    expect(context.plan("p1", { text: "KYC onboarding" }).plan.injected[0]?.overdue).toBe(false);
  });

  it("counts briefs and full reads, and only when they happen", () => {
    const { context, put } = env;
    put("cdd.md", CDD_DOC);
    context.plan("p1", { text: "kyc" });
    expect(context.library("p1").docs[0]?.stats).toMatchObject({
      timesInjected: 0,
      timesPulled: 0,
    });
    context.planForBrief("p1", { text: "kyc" });
    context.planForBrief("p1", { text: "kyc" });
    context.planForBrief("p1", { text: "unrelated" });
    expect(context.pull("p1", "cdd").body).toContain("four tiers");
    expect(context.library("p1").docs[0]?.stats).toEqual({
      timesInjected: 2,
      timesPulled: 1,
      lastInjectedAt: CONTEXT_NOW.toISOString(),
      lastPulledAt: CONTEXT_NOW.toISOString(),
    });
  });

  it("never reads or writes outside the folder through a link", () => {
    const { context, put, dir, repo } = env;
    const outside = join(dir, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.md"), "---\ntitle: Secret\n---\nDo not read.");
    put("ok.md", "---\ntitle: Ok\n---\nFine.");
    const root = join(repo, ".codefactory", "context");
    symlinkSync(outside, join(root, "linked"), "dir");
    symlinkSync(join(outside, "secret.md"), join(root, "alias.md"), "file");
    const leaves = /leaves the context folder/;

    expect(context.library("p1").docs.map((d) => d.slug)).toEqual(["ok"]);
    expect(() => context.get("p1", "linked/secret")).toThrow(leaves);
    expect(() => context.get("p1", "alias")).toThrow(leaves);
    expect(() => context.put("p1", "linked/secret", CDD_DOC)).toThrow(leaves);
    expect(() =>
      context.create("p1", { slug: "linked/new", meta: contextMeta({ title: "x" }), body: "" }),
    ).toThrow(leaves);
    expect(() => context.remove("p1", "linked/secret")).toThrow(leaves);
    expect(readFileSync(join(outside, "secret.md"), "utf8")).toContain("Do not read.");
  });
});
