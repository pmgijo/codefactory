import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadEmbedder, similarity } from "../src/services/context/embedding/embedder";
import {
  createSimilarityScorer,
  findContextModelDir,
} from "../src/services/context/embedding/similarity";
import reference from "./support/context-embedding-reference.json";
import { createContextEnv } from "./support/context-env";

/**
 * The shipped similarity model (§12.7): the files are the ones the manifest names, and our
 * tokenizer and averaging give the vectors the reference implementation gives.
 */

const dir = findContextModelDir();
const manifest = dir
  ? (JSON.parse(readFileSync(resolve(dir, "manifest.json"), "utf8")) as {
      rows: number;
      dim: number;
      sha256: string;
      license: string;
    })
  : null;

describe("the shipped context model", () => {
  it("is in the repository, as the manifest describes it, with its licence", () => {
    expect(dir).not.toBeNull();
    if (!dir || !manifest) return;
    const model = readFileSync(resolve(dir, "model.q8"));
    expect(createHash("sha256").update(model).digest("hex")).toBe(manifest.sha256);
    expect(model.length).toBe(manifest.rows * 4 + manifest.rows * manifest.dim);
    expect(manifest.license).toBe("MIT");
    expect(readFileSync(resolve(dir, "LICENSE.txt"), "utf8")).toContain("MIT License");
  });

  it("gives the vectors of the reference implementation, to the precision of 8-bit rows", () => {
    if (!dir || !manifest) throw new Error("model missing");
    const embedder = loadEmbedder(dir, manifest.rows, manifest.dim);
    reference.texts.forEach((text, i) => {
      const expected = Float32Array.from(reference.vectors[i] as number[]);
      const got = embedder.embed(text);
      // Unit vectors: the dot product is the cosine. Empty text is the zero vector in both.
      expect(similarity(got, expected)).toBeGreaterThan(text === "" ? -1 : 0.999);
      if (text === "") expect(got.every((v) => v === 0)).toBe(true);
    });
  });

  it("puts related texts close and unrelated ones far, whatever the wording", () => {
    if (!dir || !manifest) throw new Error("model missing");
    const e = loadEmbedder(dir, manifest.rows, manifest.dim);
    const work = e.embed("Users can't log in after resetting their password");
    const auth = e.embed("Authentication and sessions. How users sign in, password reset.");
    const fees = e.embed("Fee schedules. How loan origination fees are calculated.");
    expect(similarity(work, auth)).toBeGreaterThan(similarity(work, fees) + 0.15);
  });
});

describe("a project's plan with the shipped model", () => {
  const DOC = (title: string, summary: string, keywords: string) =>
    `---\ntitle: ${title}\nsummary: ${summary}\nkeywords: [${keywords}]\n---\nBody.\n`;

  it("finds a document the work words differently, and says why", async () => {
    const env = createContextEnv({ similarity: createSimilarityScorer() });
    try {
      env.put(
        "security/auth.md",
        DOC(
          "Authentication and sessions",
          "How users sign in, password reset and session expiry.",
          "oauth",
        ),
      );
      env.put(
        "domain/fees.md",
        DOC("Loan fees", "How origination fees and late fees are calculated.", "fee"),
      );
      const { plan } = env.context.plan("p1", {
        text: "Users can't log in after resetting their password, the session expires at once",
      });
      expect(plan.injected.map((d) => [d.slug, d.reason])).toEqual([["security/auth", "similar"]]);
      expect(plan.injected[0]?.matched).toEqual([]);
      expect(plan.injected[0]?.similarity).toBeGreaterThan(0.25);
      // Nothing close, nothing sent: a task about something else brings in no document.
      expect(env.context.plan("p1", { text: "Fix a typo in the README" }).plan.injected).toEqual(
        [],
      );
    } finally {
      await env.close();
    }
  });
});

describe("the similarity scorer", () => {
  const doc = (title: string, summary: string) =>
    ({ meta: { title, keywords: [], tags: [] }, summary, slug: title }) as never;

  it("scores a document against the work, and nothing for empty work", () => {
    const scorer = createSimilarityScorer();
    expect(scorer).not.toBeNull();
    expect(scorer?.forWork("   ")).toBeNull();
    const score = scorer?.forWork("Customers are charged twice for one invoice");
    const billing = score?.(doc("Subscriptions and invoicing", "Invoice generation and dunning."));
    const logging = score?.(doc("Logging", "Structured log format and alert thresholds."));
    expect(billing).toBeGreaterThan(logging ?? 1);
  });

  it("falls back to keywords alone, and says so, when the model doesn't match its manifest", () => {
    if (!dir) throw new Error("model missing");
    const copy = mkdtempSync(join(tmpdir(), "codefactory-model-"));
    try {
      for (const file of ["manifest.json", "vocab.txt", "model.q8"]) {
        cpSync(resolve(dir, file), join(copy, file));
      }
      const bytes = readFileSync(join(copy, "model.q8"));
      bytes[100] = (bytes[100] ?? 0) ^ 1;
      writeFileSync(join(copy, "model.q8"), bytes);
      const messages: string[] = [];
      const scorer = createSimilarityScorer({ dir: copy, onError: (m) => messages.push(m) });
      expect(scorer?.forWork("Customers are charged twice")).toBeNull();
      expect(messages.join()).toContain("does not match its manifest");
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});
