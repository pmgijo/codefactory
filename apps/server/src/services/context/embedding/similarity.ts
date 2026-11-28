import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ContextDoc } from "@codefactory/contracts";
import { type Embedder, loadEmbedder, similarity } from "./embedder";

/**
 * How close each document of a project's library is to a piece of work (§12.7), from the static
 * embeddings of CodeFactory's shipped model. A document is read as its title, its summary and its
 * keywords: what an author wrote to describe it, which is also what a brief carries.
 */

interface Manifest {
  rows: number;
  dim: number;
  sha256: string;
}

/** The model folder in the repository (`apps/server/models/`) or next to a bundle (`dist/models/`). */
export function findContextModelDir(explicit?: string): string | null {
  const here = import.meta.dirname;
  const candidates = [
    explicit,
    resolve(here, "../../../../models/potion-base-8m"),
    resolve(here, "models/potion-base-8m"),
    resolve(here, "../models/potion-base-8m"),
  ].filter((c): c is string => Boolean(c));
  return candidates.find((c) => existsSync(resolve(c, "manifest.json"))) ?? null;
}

/** The text a document is measured by. */
export function documentText(doc: ContextDoc): string {
  return [doc.meta.title, doc.summary, ...doc.meta.keywords, ...doc.meta.tags]
    .filter(Boolean)
    .join(". ");
}

/** Vectors kept at most (1 KB each): a few thousand documents across all projects. */
const MAX_CACHED = 5_000;

export interface SimilarityScorer {
  /** A function that scores documents against this work's text; null for text with no content. */
  forWork(text: string): ((doc: ContextDoc) => number) | null;
}

/**
 * Loads the model on first use and keeps each document's vector until its text changes. Returns
 * null when the model isn't there or doesn't match its manifest: briefs then use keywords alone,
 * and `onError` says why once.
 */
export function createSimilarityScorer(
  opts: { dir?: string; onError?: (message: string) => void } = {},
): SimilarityScorer | null {
  const dir = findContextModelDir(opts.dir);
  if (!dir) {
    opts.onError?.("context: the similarity model is not installed; briefs use keywords only");
    return null;
  }
  let embedder: Embedder | null | undefined;
  const vectors = new Map<string, Float32Array>();

  const load = (): Embedder | null => {
    if (embedder !== undefined) return embedder;
    try {
      const manifest = JSON.parse(readFileSync(resolve(dir, "manifest.json"), "utf8")) as Manifest;
      const model = readFileSync(resolve(dir, "model.q8"));
      if (createHash("sha256").update(model).digest("hex") !== manifest.sha256) {
        throw new Error("model.q8 does not match its manifest");
      }
      embedder = loadEmbedder(dir, manifest.rows, manifest.dim);
    } catch (error) {
      embedder = null;
      opts.onError?.(
        `context: the similarity model could not be loaded (${error instanceof Error ? error.message : String(error)}); briefs use keywords only`,
      );
    }
    return embedder;
  };

  return {
    forWork(text) {
      if (text.trim() === "") return null;
      const model = load();
      if (!model) return null;
      const work = model.embed(text);
      return (doc) => {
        // Keyed by the text, so projects that share a slug never share a vector, and an edited
        // document is measured afresh.
        const body = documentText(doc);
        const hash = createHash("sha1").update(body).digest("hex");
        let vector = vectors.get(hash);
        if (!vector) {
          vector = model.embed(body);
          if (vectors.size >= MAX_CACHED) vectors.clear();
          vectors.set(hash, vector);
        }
        return similarity(work, vector);
      };
    },
  };
}
