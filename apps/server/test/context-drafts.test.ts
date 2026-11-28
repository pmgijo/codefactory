import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { ContextDraftSubmission } from "@codefactory/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ContextDrafts } from "../src/services/context/drafts";
import { CDD_DOC, CONTEXT_NOW, type ContextEnv, createContextEnv } from "./support/context-env";

/**
 * Context drafts (§12.7): an import's proposals wait in `.codefactory/context-drafts/`, outside
 * the library, until a person approves or rejects them.
 */

let env: ContextEnv;
let drafts: ContextDrafts;
const draftFile = (slug: string) => join(env.repo, ".codefactory", "context-drafts", `${slug}.md`);

beforeEach(() => {
  env = createContextEnv();
  drafts = new ContextDrafts({
    projects: { get: () => ({ id: "p1", path: env.repo }) as never },
    library: env.context,
  });
});
afterEach(() => env.close());

const SLUG = "regulatory/aml-kyc/cdd-requirements";
const submission = (over: Partial<ContextDraftSubmission> = {}): ContextDraftSubmission => ({
  slug: SLUG,
  title: "CDD requirements",
  summary: "Customers are verified in four tiers.",
  keywords: ["kyc"],
  sourceUrl: "https://policies.example/aml/cdd",
  reviewEveryDays: 90,
  body: "Tier four needs enhanced due diligence.",
  ...over,
});

describe("context drafts", () => {
  it("keeps a proposal out of the library, the briefs and the agents' tools", () => {
    const draft = drafts.submit("p1", submission());
    expect(draft).toMatchObject({ slug: SLUG, replaces: false, meta: { reviewEveryDays: 90 } });
    expect(existsSync(draftFile(SLUG))).toBe(true);
    expect(drafts.list("p1").drafts.map((d) => d.slug)).toEqual([SLUG]);

    expect(env.context.library("p1").docs).toEqual([]);
    expect(env.context.hasAny("p1")).toBe(false);
    expect(env.context.plan("p1", { text: "Add KYC checks" })).toMatchObject({
      total: 0,
      plan: { injected: [] },
    });
    expect(() => env.context.pull("p1", SLUG)).toThrow(/No context document/);
  });

  it("moves an approved draft into the library, as edited, and marks it reviewed", () => {
    drafts.submit("p1", submission());
    const edited = drafts.get("p1", SLUG).contents.replace("Tier four", "Tier 4");
    const saved = drafts.approve("p1", SLUG, edited);
    expect(saved.doc.meta.lastReviewedAt).toBe(CONTEXT_NOW.toISOString());
    expect(saved.body).toBe("Tier 4 needs enhanced due diligence.");
    expect(existsSync(draftFile(SLUG))).toBe(false);
    expect(drafts.list("p1").drafts).toEqual([]);
    expect(env.context.plan("p1", { text: "Add KYC checks" }).plan.injected[0]?.slug).toBe(SLUG);
    expect(() => drafts.approve("p1", SLUG)).toThrow(/No context draft/);
  });

  it("shows the document a draft would replace, and keeps the draft when approval fails", () => {
    env.put(`${SLUG}.md`, CDD_DOC);
    drafts.submit("p1", submission());
    const content = drafts.get("p1", SLUG);
    expect(content.draft.replaces).toBe(true);
    expect(content.current).toBe(CDD_DOC);
    expect(() => drafts.approve("p1", SLUG, "no front matter")).toThrow(/front matter/);
    expect(existsSync(draftFile(SLUG))).toBe(true);
    expect(env.read(`${SLUG}.md`)).toBe(CDD_DOC);
    drafts.reject("p1", SLUG);
    expect(existsSync(draftFile(SLUG))).toBe(false);
    // The folders the draft leaves empty go with it; the drafts folder itself stays.
    const root = join(env.repo, ".codefactory", "context-drafts");
    expect(existsSync(join(root, "regulatory"))).toBe(false);
    expect(existsSync(root)).toBe(true);
    expect(env.read(`${SLUG}.md`)).toBe(CDD_DOC);
    expect(() => drafts.reject("p1", SLUG)).toThrow(/No context draft/);
  });

  it("masks secrets a page carried and never writes outside the drafts folder", () => {
    const secret = "abcdef1234567890abcdef1234567890";
    const draft = drafts.submit(
      "p1",
      submission({ body: `Call the API with Authorization: Bearer ${secret}.` }),
    );
    expect(drafts.get("p1", draft.slug).contents).not.toContain(secret);

    const outside = join(env.dir, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(env.repo, ".codefactory", "context-drafts", "linked"), "dir");
    expect(() => drafts.submit("p1", submission({ slug: "linked/escape" }))).toThrow(
      /leaves the context folder/,
    );
    expect(existsSync(join(outside, "escape.md"))).toBe(false);
  });
});
