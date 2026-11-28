import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONTEXT_IMPORT_PAGE_MAX_CHARS,
  type ContextDraftSubmission,
  ContextDraftSubmission as DraftSchema,
  redactAndCount,
} from "@codefactory/contracts";

/**
 * What an import keeps on disk (§12.7), under `<data folder>/context-imports/<importId>/`:
 *
 * - `pages/<pageId>.txt`: the text of each page the collector saved, masked and size-capped;
 * - `drafts/<topicId>.json`: a writer's draft until its check has run.
 *
 * Both are unreviewed text taken from a website, so they live in CodeFactory's data folder and
 * never in the project: nothing here is committed, reaches a worktree or is read for a brief.
 * Ids are checked against their pattern before they become part of a path.
 */

const PAGE_ID = /^p\d{1,3}$/;
const TOPIC_ID = /^t\d{1,3}$/;
const IMPORT_ID = /^[A-Za-z0-9-]{1,64}$/;

/** Page text as it is stored: masked, cut to the cap, with what that did to it. */
export interface StoredText {
  text: string;
  chars: number;
  hash: string;
  masked: number;
  truncated: boolean;
}

/**
 * Text ready to store: line endings normalised, runs of blank lines collapsed, secret-looking
 * values masked, cut to `CONTEXT_IMPORT_PAGE_MAX_CHARS`. `alreadyCut` says the reader stopped early.
 */
export function prepareText(raw: string, alreadyCut = false): StoredText {
  const tidy = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const cut = tidy.length > CONTEXT_IMPORT_PAGE_MAX_CHARS;
  const redaction = redactAndCount(cut ? tidy.slice(0, CONTEXT_IMPORT_PAGE_MAX_CHARS) : tidy);
  return {
    text: redaction.text,
    chars: redaction.text.length,
    hash: createHash("sha256").update(redaction.text).digest("hex"),
    masked: redaction.count,
    truncated: cut || alreadyCut,
  };
}

export class ImportFiles {
  /** `root` is `<data folder>/context-imports`. */
  constructor(private readonly root: string) {}

  private dir(importId: string, kind: "pages" | "drafts"): string {
    if (!IMPORT_ID.test(importId)) throw new Error(`Not an import id: ${importId}`);
    return join(this.root, importId, kind);
  }

  private write(file: string, text: string): void {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, file);
  }

  writePage(importId: string, pageId: string, text: string): void {
    if (!PAGE_ID.test(pageId)) throw new Error(`Not a page id: ${pageId}`);
    const dir = this.dir(importId, "pages");
    mkdirSync(dir, { recursive: true });
    this.write(join(dir, `${pageId}.txt`), text);
  }

  /** A page's stored text, or null when its file is gone. */
  readPage(importId: string, pageId: string): string | null {
    if (!PAGE_ID.test(pageId)) return null;
    const file = join(this.dir(importId, "pages"), `${pageId}.txt`);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  }

  /** Hold a writer's draft until its check has run (replacing the topic's earlier one). */
  writeDraft(importId: string, topicId: string, draft: ContextDraftSubmission): void {
    if (!TOPIC_ID.test(topicId)) throw new Error(`Not a topic id: ${topicId}`);
    const dir = this.dir(importId, "drafts");
    mkdirSync(dir, { recursive: true });
    this.write(join(dir, `${topicId}.json`), JSON.stringify(draft));
  }

  /** The topic's held draft, or null when it has none (or its file doesn't parse). */
  readDraft(importId: string, topicId: string): ContextDraftSubmission | null {
    if (!TOPIC_ID.test(topicId)) return null;
    const file = join(this.dir(importId, "drafts"), `${topicId}.json`);
    if (!existsSync(file)) return null;
    try {
      return DraftSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return null;
    }
  }

  removeDraft(importId: string, topicId: string): void {
    if (!TOPIC_ID.test(topicId)) return;
    rmSync(join(this.dir(importId, "drafts"), `${topicId}.json`), { force: true });
  }
}
