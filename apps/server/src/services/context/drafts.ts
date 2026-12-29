import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  CONTEXT_DRAFTS_DIR,
  CONTEXT_FILE_MAX_BYTES,
  CONTEXT_MAX_DRAFTS,
  type ContextDocContent,
  ContextDocMeta,
  type ContextDraft,
  type ContextDraftCheck,
  type ContextDraftContent,
  type ContextDraftList,
  type ContextDraftSubmission,
  redactAndCount,
  SURVEY_REVIEW_EVERY_DAYS,
  type SurveyDraftSubmission,
} from "@codefactory/contracts";
import { replaceFileSync } from "../../replace-file";
import { badRequest, conflict, errorMessage, notFound, ServiceError } from "../errors";
import type { ProjectService } from "../projects/project-service";
import type { ContextService } from "./context-service";
import {
  assertInsideContext,
  contextFile,
  loadContextDoc,
  NO_STATS,
  readContextDir,
  removeContextFile,
} from "./files";
import { parseContextMarkdown, serializeContextMarkdown } from "./markdown";

export interface ContextDraftsDeps {
  projects: Pick<ProjectService, "get">;
  /** The library a draft is approved into. */
  library: Pick<ContextService, "accept">;
  /**
   * How each waiting draft's check against its source pages went, by slug: the site import that
   * wrote it knows (`ContextImportService.draftChecks`). Absent: no draft has a check.
   */
  checks?: (projectId: string) => ReadonlyMap<string, ContextDraftCheck>;
  /** A person approved or rejected a draft: its import records the decision. */
  onDecided?: (projectId: string, slug: string, decision: "approved" | "rejected") => void;
  log?: (message: string) => void;
}

/**
 * Context drafts (§12.7): documents an import proposed, kept in `.codefactory/context-drafts/`
 * until a person decides. Nothing reads this folder for a brief or an agent tool, so text taken
 * from a website reaches no agent before a person approved it. Approving writes the document
 * into the library and removes the draft; rejecting removes it.
 */
export class ContextDrafts {
  constructor(private readonly deps: ContextDraftsDeps) {}

  private path(projectId: string): string {
    return this.deps.projects.get(projectId).path;
  }

  private file(projectPath: string, slug: string): string {
    const file = contextFile(projectPath, slug, CONTEXT_DRAFTS_DIR);
    try {
      assertInsideContext(projectPath, file, CONTEXT_DRAFTS_DIR);
    } catch (error) {
      throw badRequest(errorMessage(error), "context_outside_folder");
    }
    return file;
  }

  /** The check of each waiting draft, by slug; empty when it can't be read. */
  private checks(projectId: string): ReadonlyMap<string, ContextDraftCheck> {
    try {
      return this.deps.checks?.(projectId) ?? new Map();
    } catch (error) {
      this.deps.log?.(`context: draft checks of ${projectId}: ${errorMessage(error)}`);
      return new Map();
    }
  }

  private decided(projectId: string, slug: string, decision: "approved" | "rejected"): void {
    try {
      this.deps.onDecided?.(projectId, slug, decision);
    } catch (error) {
      // The decision itself stands: the file is already moved or removed.
      this.deps.log?.(`context: recording the decision on ${slug}: ${errorMessage(error)}`);
    }
  }

  list(projectId: string): ContextDraftList {
    const path = this.path(projectId);
    const { docs, errors } = readContextDir(path, undefined, CONTEXT_DRAFTS_DIR);
    const checks = this.checks(projectId);
    const drafts = docs.map(
      ({ stats: _stats, ...doc }): ContextDraft => ({
        ...doc,
        replaces: existsSync(contextFile(path, doc.slug)),
        check: checks.get(doc.slug) ?? null,
      }),
    );
    return { dir: CONTEXT_DRAFTS_DIR, drafts, errors };
  }

  get(projectId: string, slug: string): ContextDraftContent {
    const path = this.path(projectId);
    if (!existsSync(this.file(path, slug))) {
      throw notFound(`No context draft ${slug}`, "context_draft_not_found");
    }
    let loaded: ReturnType<typeof loadContextDoc>;
    try {
      loaded = loadContextDoc(path, slug, NO_STATS, CONTEXT_DRAFTS_DIR);
    } catch (error) {
      throw new ServiceError(422, "context_invalid", `${slug}: ${errorMessage(error)}`);
    }
    const { stats: _stats, ...doc } = loaded.doc;
    let current: string | null = null;
    try {
      current = existsSync(contextFile(path, slug)) ? loadContextDoc(path, slug).contents : null;
    } catch {
      // The document it would replace doesn't parse: shown as new, and approving replaces it.
    }
    const check = this.checks(projectId).get(slug) ?? null;
    return {
      draft: { ...doc, replaces: current !== null, check },
      contents: loaded.contents,
      current,
    };
  }

  /**
   * A site import's checked draft becomes a draft file (replacing an earlier draft of the same
   * slug). Secret-looking values in it are masked: the text comes from a website.
   */
  submit(projectId: string, submission: ContextDraftSubmission): ContextDraft {
    const clean = (text: string) => redactAndCount(text).text;
    const meta = ContextDocMeta.parse({
      title: clean(submission.title),
      summary: clean(submission.summary),
      keywords: submission.keywords,
      sourceUrl: clean(submission.sourceUrl),
      ...(submission.reviewEveryDays ? { reviewEveryDays: submission.reviewEveryDays } : {}),
    });
    return this.write(projectId, submission.slug, meta, clean(submission.body));
  }

  /**
   * A ground-truth survey's document (§12.8) becomes a draft under its kind's slug, replacing an
   * earlier draft of it. It is due for review every `SURVEY_REVIEW_EVERY_DAYS`, ends with the
   * files it was written from, and its secret-looking values are masked like an import's.
   */
  submitSurvey(projectId: string, slug: string, submission: SurveyDraftSubmission): ContextDraft {
    const clean = (text: string) => redactAndCount(text).text;
    const meta = ContextDocMeta.parse({
      title: clean(submission.title),
      summary: clean(submission.summary),
      keywords: submission.keywords,
      tags: ["ground-truth"],
      reviewEveryDays: SURVEY_REVIEW_EVERY_DAYS,
    });
    const sources = submission.sources.map((p) => `- \`${p.replaceAll("`", "")}\``).join("\n");
    const body = `${clean(submission.body).trimEnd()}\n\n## Sources\n\n${sources}\n`;
    return this.write(projectId, slug, meta, body);
  }

  private write(projectId: string, slug: string, meta: ContextDocMeta, body: string): ContextDraft {
    const path = this.path(projectId);
    const file = this.file(path, slug);
    const existing = this.list(projectId).drafts;
    if (existing.length >= CONTEXT_MAX_DRAFTS && !existsSync(file)) {
      throw conflict(
        `${CONTEXT_MAX_DRAFTS} drafts already wait for review: approve or reject some first`,
        "context_drafts_full",
      );
    }
    const text = serializeContextMarkdown(meta, body);
    if (Buffer.byteLength(text, "utf8") > CONTEXT_FILE_MAX_BYTES) {
      throw new ServiceError(
        413,
        "context_too_large",
        `A context document is limited to ${CONTEXT_FILE_MAX_BYTES / 1000} KB: split it by topic`,
      );
    }
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text, "utf8");
    replaceFileSync(tmp, file);
    return this.get(projectId, slug).draft;
  }

  /**
   * A person approved the draft, as it is or as they edited it: it becomes the library document
   * of its slug, and the draft is removed. The draft stays when the library refuses the text.
   */
  approve(projectId: string, slug: string, contents?: string): ContextDocContent {
    const draft = this.get(projectId, slug);
    const text = contents ?? draft.contents;
    try {
      parseContextMarkdown(text);
    } catch (error) {
      throw badRequest(errorMessage(error), "context_invalid");
    }
    const saved = this.deps.library.accept(projectId, slug, text);
    this.remove(projectId, slug);
    this.decided(projectId, slug, "approved");
    return saved;
  }

  /** A person rejected the draft: its file is removed. */
  reject(projectId: string, slug: string): void {
    const path = this.path(projectId);
    if (!existsSync(this.file(path, slug))) {
      throw notFound(`No context draft ${slug}`, "context_draft_not_found");
    }
    this.remove(projectId, slug);
    this.decided(projectId, slug, "rejected");
  }

  private remove(projectId: string, slug: string): void {
    const path = this.path(projectId);
    removeContextFile(path, this.file(path, slug), CONTEXT_DRAFTS_DIR);
  }
}
