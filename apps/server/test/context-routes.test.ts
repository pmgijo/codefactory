import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ContextDocContent,
  ContextDraftContent,
  ContextDraftList,
  ContextLibrary,
  ContextPlanResponse,
  ContextPreview,
  CreateProjectResponse,
} from "@codefactory/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type RunningServer, startServer } from "../src";
import { removeTree } from "./support/remove-tree";

/** The context library over HTTP (§12.7): `/api/projects/:id/context/...` on a real server. */

const TOKEN = "c".repeat(64);
const SLUG = "regulatory/aml-kyc/cdd-requirements";
let home: string;
let server: RunningServer;
let projectId: string;
let base: string;

const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const doc = `/doc?slug=${encodeURIComponent(SLUG)}`;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "codefactory-ctxr-"));
  mkdirSync(join(home, "loans"));
  server = await startServer({
    port: 0,
    dataDir: join(home, "data"),
    token: TOKEN,
    runner: false,
    secrets: "memory",
    checkSetupOnStart: false,
    userHome: home,
  });
  const created = await api("POST", "/projects", {
    source: { type: "local", path: join(home, "loans") },
  });
  projectId = CreateProjectResponse.parse(created.body).project.id;
  base = `/projects/${projectId}/context`;
}, 60_000);

afterAll(async () => {
  await server?.close();
  await removeTree(home);
});

describe("context routes", () => {
  it("create, read, plan, review, replace and delete a document", async () => {
    expect(ContextLibrary.parse((await api("GET", base)).body).docs).toEqual([]);

    const created = await api("POST", `${base}/doc`, {
      slug: SLUG,
      meta: { title: "CDD requirements", keywords: ["kyc"], reviewEveryDays: 30 },
      body: "Customers are verified in four tiers.",
    });
    expect(created.status).toBe(201);
    expect(ContextDocContent.parse(created.body).doc.summary).toBe(
      "Customers are verified in four tiers.",
    );
    const file = join(home, "loans", ".codefactory", "context", `${SLUG}.md`);
    expect(readFileSync(file, "utf8")).toContain("title: CDD requirements");
    expect((await api("POST", `${base}/doc`, { slug: SLUG, meta: {} })).status).toBe(400);
    expect(
      (await api("POST", `${base}/doc`, { slug: SLUG, meta: { title: "Again" } })).body,
    ).toMatchObject({ error: { code: "context_exists" } });

    const planned = ContextPlanResponse.parse(
      (await api("POST", `${base}/plan`, { text: "Add KYC checks", workType: "feature" })).body,
    );
    expect(planned.total).toBe(1);
    expect(planned.plan.injected[0]).toMatchObject({ slug: SLUG, matched: ["kyc"], overdue: true });
    // Asking for a plan sends nothing, so nothing is counted.
    expect(ContextDocContent.parse((await api("GET", base + doc)).body).doc.stats).toMatchObject({
      timesInjected: 0,
    });

    const reviewed = ContextDocContent.parse(
      (await api("POST", `${base}/reviewed`, { slug: SLUG })).body,
    );
    expect(reviewed.doc.meta.lastReviewedAt).toBeDefined();

    const preview = await api("POST", `${base}/preview`, { contents: "no front matter" });
    expect(ContextPreview.parse(preview.body)).toMatchObject({ meta: null });
    expect(
      (await api("PUT", `${base}/doc`, { slug: SLUG, contents: "no front matter" })).body,
    ).toMatchObject({ error: { code: "context_invalid" } });
    const replaced = await api("PUT", `${base}/doc`, {
      slug: SLUG,
      contents: "---\ntitle: CDD v2\n---\nNew text.",
    });
    expect(ContextDocContent.parse(replaced.body).doc.meta.title).toBe("CDD v2");

    expect((await api("DELETE", base + doc)).body).toEqual({ slug: SLUG });
    expect((await api("GET", base + doc)).body).toMatchObject({
      error: { code: "context_not_found" },
    });
  });

  it("list, approve and reject drafts, which stay out of the library until approved", async () => {
    const drafts = join(home, "loans", ".codefactory", "context-drafts", "security");
    mkdirSync(drafts, { recursive: true });
    const text = "---\ntitle: PII handling\nkeywords: [pii]\n---\nMask account numbers.\n";
    writeFileSync(join(drafts, "pii-handling.md"), text);
    writeFileSync(join(drafts, "old-rule.md"), "---\ntitle: Old rule\n---\nGone.\n");

    const listed = ContextDraftList.parse((await api("GET", `${base}/drafts`)).body);
    expect(listed.drafts.map((d) => [d.slug, d.replaces])).toEqual([
      ["security/old-rule", false],
      ["security/pii-handling", false],
    ]);
    expect(ContextLibrary.parse((await api("GET", base)).body).docs).toEqual([]);
    const one = await api("GET", `${base}/drafts/doc?slug=security%2Fpii-handling`);
    expect(ContextDraftContent.parse(one.body)).toMatchObject({ contents: text, current: null });

    const approved = await api("POST", `${base}/drafts/approve`, {
      slug: "security/pii-handling",
    });
    expect(ContextDocContent.parse(approved.body).doc.meta.lastReviewedAt).toBeDefined();
    expect((await api("DELETE", `${base}/drafts/doc?slug=security%2Fold-rule`)).status).toBe(200);
    expect(ContextDraftList.parse((await api("GET", `${base}/drafts`)).body).drafts).toEqual([]);
    expect(ContextLibrary.parse((await api("GET", base)).body).docs.map((d) => d.slug)).toEqual([
      "security/pii-handling",
    ]);
    expect(
      (await api("POST", `${base}/drafts/approve`, { slug: "security/old-rule" })).body,
    ).toMatchObject({ error: { code: "context_draft_not_found" } });
    expect((await api("POST", `${base}/import`, { url: "ftp://x.example" })).status).toBe(400);
  });

  it("refuse a slug that isn't a safe path, and a project that doesn't exist", async () => {
    for (const slug of ["../../etc/passwd", "a/b/c/d", "/abs", "A"]) {
      const res = await api("GET", `${base}/doc?slug=${encodeURIComponent(slug)}`);
      expect(res.status, slug).toBe(400);
    }
    expect((await api("PUT", `${base}/doc`, { slug: "../x", contents: "x" })).status).toBe(400);
    expect((await api("GET", "/projects/nope/context")).status).toBe(404);
    expect((await api("POST", "/projects/nope/context/preview", { contents: "x" })).status).toBe(
      404,
    );
  });
});
