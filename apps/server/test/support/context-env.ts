import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ContextDocMeta, Project } from "@codefactory/contracts";
import { type Database, openDatabase } from "../../src/db/client";
import {
  ContextService,
  type ContextServiceDeps,
} from "../../src/services/context/context-service";
import { ContextStatsStore } from "../../src/services/context/stats";
import { removeTree } from "./remove-tree";

/** The context library over real files and a real database, for one project `p1`. */
export interface ContextEnv {
  /** Temp folder holding the project (`repo`) and the database. */
  dir: string;
  repo: string;
  db: Database;
  context: ContextService;
  /** Write a file under the project's context folder. */
  put: (path: string, text: string) => void;
  read: (path: string) => string;
  close: () => Promise<void>;
}

export const CONTEXT_NOW = new Date("2026-11-28T10:00:00.000Z");

/** A document's fields with every default filled in. */
export const contextMeta = (over: Partial<ContextDocMeta> & { title: string }): ContextDocMeta => ({
  summary: "",
  tags: [],
  keywords: [],
  workTypes: [],
  inject: "match",
  ...over,
});

/** A document with a comment and a key CodeFactory doesn't know, due for review since January. */
export const CDD_DOC = [
  "---",
  "title: CDD requirements",
  "# Owned by the compliance team.",
  "keywords: [kyc, due diligence]",
  "owner: compliance",
  "reviewEveryDays: 30",
  "lastReviewedAt: 2026-01-01",
  "---",
  "# CDD requirements",
  "",
  "Customers are verified in four tiers by risk rating.",
  "",
  "Enhanced due diligence applies above the third tier.",
  "",
].join("\n");

export function createContextEnv(
  opts: { similarity?: ContextServiceDeps["similarity"] } = {},
): ContextEnv {
  const dir = mkdtempSync(join(tmpdir(), "codefactory-context-"));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  const db = openDatabase(join(dir, "codefactory.db"));
  const file = (path: string) => join(repo, ".codefactory", "context", path);
  return {
    dir,
    repo,
    db,
    context: new ContextService({
      projects: { get: () => ({ id: "p1", name: "Loans", path: repo }) as Project },
      stats: new ContextStatsStore(db.db),
      similarity: opts.similarity,
      now: () => CONTEXT_NOW,
    }),
    put(path, text) {
      mkdirSync(dirname(file(path)), { recursive: true });
      writeFileSync(file(path), text);
    },
    read: (path) => readFileSync(file(path), "utf8"),
    async close() {
      db.close();
      await removeTree(dir);
    },
  };
}
