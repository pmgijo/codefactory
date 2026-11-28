import { describe, expect, it } from "vitest";
import {
  type ContextDoc,
  ContextDocContent,
  ContextDocMeta,
  type ContextDocMetaInit,
  ContextLibrary,
  ContextPlanResponse,
  ContextSlug,
  CreateContextDocRequest,
  contextDirOf,
  contextFreshness,
  estimateTokens,
  selectContext,
} from "../src";
import { ts } from "./fixtures";

/** The context library (§12.7): documents and their slugs. Selection is in `context-select.test.ts`. */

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

describe("context documents", () => {
  it("round-trip a document, the library and a plan", () => {
    const d = doc("regulatory/aml-kyc/cdd-requirements", {
      keywords: ["kyc", "due diligence"],
      tags: ["compliance"],
      workTypes: ["feature"],
      inject: "always",
      sourceUrl: "https://policies.example/cdd",
      reviewEveryDays: 30,
      lastReviewedAt: ts,
    });
    expect(d.dir).toBe("regulatory/aml-kyc");
    const library = { dir: ".codefactory/context", docs: [d], errors: [] };
    expect(ContextLibrary.parse(JSON.parse(JSON.stringify(library)))).toEqual(library);
    const content = { doc: d, contents: "---\ntitle: x\n---\n", body: "" };
    expect(ContextDocContent.parse(JSON.parse(JSON.stringify(content)))).toEqual(content);
    const response = { plan: selectContext([d], { text: "Add KYC checks" }, { now }), total: 1 };
    expect(response.plan.injected).toHaveLength(1);
    expect(ContextPlanResponse.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
  });

  it("fills a document's defaults and reads a plain date as that day", () => {
    const meta = ContextDocMeta.parse({ title: " CDD ", lastReviewedAt: "2026-11-01" });
    expect(meta).toEqual({
      title: "CDD",
      summary: "",
      tags: [],
      keywords: [],
      workTypes: [],
      inject: "match",
      lastReviewedAt: "2026-11-01T00:00:00.000Z",
    });
    expect(ContextDocMeta.safeParse({ title: "" }).success).toBe(false);
    expect(ContextDocMeta.safeParse({ title: "x", inject: "sometimes" }).success).toBe(false);
  });

  it("accepts only slugs that are safe relative paths, at most two folders deep", () => {
    for (const ok of ["overview", "security/pii-handling", "regulatory/aml-kyc/cdd-requirements"]) {
      expect(ContextSlug.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of [
      "",
      "../secrets",
      "a/../b",
      "/etc/passwd",
      "a//b",
      "a/b/c/d",
      "Policy",
      "a b",
      "a\\b",
      ".hidden",
      "a/.git/config",
      "policy.md",
      "a/",
    ]) {
      expect(ContextSlug.safeParse(bad).success, bad).toBe(false);
    }
    expect(CreateContextDocRequest.safeParse({ slug: "../x", meta: { title: "x" } }).success).toBe(
      false,
    );
  });

  it("tells when a document is due for review", () => {
    expect(contextFreshness({}, now)).toBe("untracked");
    expect(contextFreshness({ reviewEveryDays: 30 }, now)).toBe("overdue");
    const at = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
    expect(contextFreshness({ reviewEveryDays: 30, lastReviewedAt: at(29) }, now)).toBe("fresh");
    expect(contextFreshness({ reviewEveryDays: 30, lastReviewedAt: at(31) }, now)).toBe("overdue");
  });
});
