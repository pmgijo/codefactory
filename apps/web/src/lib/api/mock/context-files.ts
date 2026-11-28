import { ContextDocMeta } from "@codefactory/contracts";

/**
 * Context documents as the mock client reads and writes them: a small front matter reader
 * (`key: value` lines, `[a, b]` and dashed lists), enough for the documents the UI itself writes.
 * The server parses real YAML.
 */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/;

function parseFrontMatter(yaml: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let list: string[] | null = null;
  for (const line of yaml.split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && list) {
      list.push((item[1] ?? "").trim());
      continue;
    }
    const pair = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const [, key = "", raw = ""] = pair;
    const value = raw.trim().replace(/^["']|["']$/g, "");
    list = null;
    if (value === "") {
      list = [];
      out[key] = list;
    } else if (/^\[.*\]$/.test(value)) {
      out[key] = value
        .slice(1, -1)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else out[key] = /^\d+$/.test(value) ? Number(value) : value;
  }
  return out;
}

/** Throws an `Error` with a readable message when the text isn't a document. */
export function parseMockContext(contents: string): { meta: ContextDocMeta; body: string } {
  const match = FRONTMATTER.exec(contents);
  if (!match) throw new Error("Missing YAML front matter (the file must start with ---)");
  const meta = ContextDocMeta.safeParse(parseFrontMatter(match[1] ?? ""));
  if (!meta.success) {
    const issue = meta.error.issues[0];
    throw new Error(`${issue?.path.join(".") || "front matter"}: ${issue?.message ?? "invalid"}`);
  }
  return { meta: meta.data, body: (match[2] ?? "").trim() };
}

/** The declared summary, else the first paragraph that isn't a heading. */
export function mockSummary(meta: ContextDocMeta, body: string): string {
  if (meta.summary) return meta.summary;
  const paragraph = body.split(/\n\s*\n/).find((p) => p.trim() && !p.trim().startsWith("#"));
  return (paragraph ?? "").replace(/\s+/g, " ").trim();
}

export function serializeMockContext(meta: ContextDocMeta, body: string): string {
  const lines = [`title: ${meta.title}`];
  if (meta.summary) lines.push(`summary: ${meta.summary}`);
  if (meta.tags.length) lines.push(`tags: [${meta.tags.join(", ")}]`);
  if (meta.keywords.length) lines.push(`keywords: [${meta.keywords.join(", ")}]`);
  if (meta.workTypes.length) lines.push(`workTypes: [${meta.workTypes.join(", ")}]`);
  if (meta.inject !== "match") lines.push(`inject: ${meta.inject}`);
  if (meta.sourceUrl) lines.push(`sourceUrl: ${meta.sourceUrl}`);
  if (meta.reviewEveryDays) lines.push(`reviewEveryDays: ${meta.reviewEveryDays}`);
  if (meta.lastReviewedAt) lines.push(`lastReviewedAt: ${meta.lastReviewedAt}`);
  const text = body.trim();
  return `---\n${lines.join("\n")}\n---\n${text ? `\n${text}\n` : ""}`;
}

/** Drafts every mock project starts with: one new document and one update to an existing one. */
export const MOCK_CONTEXT_DRAFTS: Record<string, string> = {
  "regulatory/responsible-lending/serviceability": `---
title: Serviceability standards
summary: Assess repayments at the floor rate plus a 3% buffer; debt-to-income above 6 needs credit sign-off.
keywords: [serviceability, buffer, debt-to-income, repayment]
sourceUrl: https://policies.example/lending/serviceability
reviewEveryDays: 90
---

# Serviceability standards

Repayments are assessed at the floor rate plus a 3% buffer.
`,
  "security/pii-handling": `---
title: PII handling
summary: Never log account numbers, identity documents or dates of birth; mask all but the last four digits.
keywords: [pii, logging, account number, date of birth]
inject: always
sourceUrl: https://policies.example/security/pii
reviewEveryDays: 90
---

# PII handling

Never log a full account number or a date of birth.
`,
};

/** The library every mock project starts with. */
export const MOCK_CONTEXT_FILES: Record<string, string> = {
  "regulatory/aml-kyc/cdd-requirements": `---
title: CDD requirements
summary: Customers are verified in four tiers by risk rating; enhanced due diligence applies above tier three.
keywords: [kyc, due diligence, onboarding, identity]
tags: [compliance]
sourceUrl: https://policies.example/aml/cdd
reviewEveryDays: 30
lastReviewedAt: 2026-09-01
---

# CDD requirements

Customers are verified in four tiers by risk rating.
`,
  "security/pii-handling": `---
title: PII handling
summary: Never log account numbers or identity documents; mask all but the last four digits.
keywords: [pii, logging, account number]
inject: always
reviewEveryDays: 90
lastReviewedAt: 2026-11-10
---

# PII handling

Never log a full account number.
`,
  "architecture/system-overview": `---
title: System overview
keywords: [architecture, service, api]
---

# System overview

Three services: origination, credit decisioning and settlement.
`,
};
