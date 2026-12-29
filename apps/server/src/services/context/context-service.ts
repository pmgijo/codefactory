import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  adjustContextPlan,
  CONTEXT_DIR,
  CONTEXT_FILE_MAX_BYTES,
  type ContextChoiceInit,
  type ContextDoc,
  type ContextDocContent,
  type ContextLibrary,
  type ContextPlanRequest,
  type ContextPlanResponse,
  type ContextPreview,
  type CreateContextDocRequest,
  estimateTokens,
  selectContext,
} from "@codefactory/contracts";
import { replaceFileSync } from "../../replace-file";
import { badRequest, conflict, errorMessage, notFound, ServiceError } from "../errors";
import type { ProjectService } from "../projects/project-service";
import type { SimilarityScorer } from "./embedding/similarity";
import {
  assertInsideContext,
  contextFile,
  hasContextFiles,
  type LoadedContextDoc,
  loadContextDoc,
  NO_STATS,
  readContextDir,
  removeContextFile,
} from "./files";
import {
  parseContextMarkdown,
  serializeContextMarkdown,
  setFrontMatterField,
  summaryOf,
} from "./markdown";
import type { ContextStatsStore } from "./stats";

export interface ContextServiceDeps {
  projects: Pick<ProjectService, "get">;
  stats: ContextStatsStore;
  /** Measures how close documents are to a piece of work; without it only keywords choose. */
  similarity?: SimilarityScorer | null;
  now?: () => Date;
  log?: (message: string) => void;
}

/**
 * A project's context library (§12.7): the documents in `.codefactory/context/`, read from the
 * project's own folder (as the vision is) and written there for a person to commit. Agents never
 * write here: `.codefactory/` is a protected area, so a change to a document reaches the default
 * branch only through a person.
 */
export class ContextService {
  constructor(private readonly deps: ContextServiceDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private path(projectId: string): string {
    return this.deps.projects.get(projectId).path;
  }

  /** Every document with its counters, and the files that aren't usable documents. */
  library(projectId: string): ContextLibrary {
    const stats = this.deps.stats.all(projectId);
    const { docs, errors } = readContextDir(
      this.path(projectId),
      (slug) => stats.get(slug) ?? NO_STATS,
    );
    return { dir: CONTEXT_DIR, docs, errors };
  }

  /** The documents alone; empty when the project or its folder can't be read. */
  docs(projectId: string): ContextDoc[] {
    try {
      return this.library(projectId).docs;
    } catch (error) {
      this.deps.log?.(`context: ${projectId}: ${errorMessage(error)}`);
      return [];
    }
  }

  /** Whether the project has any context file; cheap, and false when it can't be read. */
  hasAny(projectId: string): boolean {
    try {
      return hasContextFiles(this.path(projectId));
    } catch {
      return false;
    }
  }

  private load(projectId: string, slug: string): LoadedContextDoc {
    const path = this.path(projectId);
    if (!existsSync(contextFile(path, slug))) {
      throw notFound(`No context document ${slug}`, "context_not_found");
    }
    try {
      return loadContextDoc(path, slug, this.deps.stats.all(projectId).get(slug) ?? NO_STATS);
    } catch (error) {
      throw new ServiceError(422, "context_invalid", `${slug}: ${errorMessage(error)}`);
    }
  }

  get(projectId: string, slug: string): ContextDocContent {
    return this.load(projectId, slug);
  }

  /** What a draft parses to; never throws over the draft itself. */
  preview(contents: string): ContextPreview {
    try {
      const { meta, body } = parseContextMarkdown(contents);
      const summary = summaryOf(meta, body);
      return {
        meta,
        problem: null,
        summary,
        summaryTokens: estimateTokens(summary),
        bodyTokens: estimateTokens(body),
      };
    } catch (error) {
      return {
        meta: null,
        problem: errorMessage(error),
        summary: "",
        summaryTokens: 0,
        bodyTokens: 0,
      };
    }
  }

  /** Write a document's file atomically, after checking it parses. */
  private write(projectId: string, slug: string, contents: string): ContextDocContent {
    const text = contents.endsWith("\n") ? contents : `${contents}\n`;
    if (Buffer.byteLength(text, "utf8") > CONTEXT_FILE_MAX_BYTES) {
      throw new ServiceError(
        413,
        "context_too_large",
        `A context document is limited to ${CONTEXT_FILE_MAX_BYTES / 1000} KB`,
      );
    }
    try {
      parseContextMarkdown(text);
    } catch (error) {
      throw badRequest(errorMessage(error), "context_invalid");
    }
    const path = this.path(projectId);
    const file = contextFile(path, slug);
    this.insideFolder(path, file);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, text, "utf8");
    replaceFileSync(tmp, file);
    return this.load(projectId, slug);
  }

  /** 400 `context_outside_folder` for a path that leaves the folder through a link. */
  private insideFolder(projectPath: string, file: string): void {
    try {
      assertInsideContext(projectPath, file);
    } catch (error) {
      throw badRequest(errorMessage(error), "context_outside_folder");
    }
  }

  create(projectId: string, req: CreateContextDocRequest): ContextDocContent {
    if (existsSync(contextFile(this.path(projectId), req.slug))) {
      throw conflict(`A context document ${req.slug} already exists`, "context_exists");
    }
    return this.write(projectId, req.slug, serializeContextMarkdown(req.meta, req.body));
  }

  /** Replace a document's file as written (404 when there is none: `create` makes new ones). */
  put(projectId: string, slug: string, contents: string): ContextDocContent {
    if (!existsSync(contextFile(this.path(projectId), slug))) {
      throw notFound(`No context document ${slug}`, "context_not_found");
    }
    return this.write(projectId, slug, contents);
  }

  /**
   * A draft a person approved becomes the document `slug`, new or replacing the one there, and
   * counts as reviewed now (`drafts.ts`).
   */
  accept(projectId: string, slug: string, contents: string): ContextDocContent {
    let reviewed: string;
    try {
      reviewed = setFrontMatterField(contents, "lastReviewedAt", this.now().toISOString());
    } catch (error) {
      throw badRequest(errorMessage(error), "context_invalid");
    }
    return this.write(projectId, slug, reviewed);
  }

  /** A person confirmed the document is current: `lastReviewedAt` becomes now. */
  markReviewed(projectId: string, slug: string): ContextDocContent {
    const { contents } = this.load(projectId, slug);
    return this.write(
      projectId,
      slug,
      setFrontMatterField(contents, "lastReviewedAt", this.now().toISOString()),
    );
  }

  remove(projectId: string, slug: string): void {
    const path = this.path(projectId);
    const file = contextFile(path, slug);
    if (!existsSync(file)) throw notFound(`No context document ${slug}`, "context_not_found");
    this.insideFolder(path, file);
    removeContextFile(path, file);
    this.deps.stats.remove(projectId, slug);
  }

  /**
   * What a brief for this work would carry, with a person's choice applied when there is one
   * (`ContextChoice`: documents removed and added). Changes nothing.
   */
  plan(
    projectId: string,
    request: ContextPlanRequest,
    choice?: ContextChoiceInit,
  ): ContextPlanResponse {
    const docs = this.docs(projectId);
    const similarity = this.deps.similarity?.forWork(request.text) ?? undefined;
    const chosen = selectContext(docs, request, { now: this.now(), similarity });
    const plan = choice ? adjustContextPlan(chosen, docs, choice, this.now()) : chosen;
    return { plan, total: docs.length };
  }

  /** `plan`, and count its documents as sent: for a brief that is about to go out. */
  planForBrief(
    projectId: string,
    request: ContextPlanRequest,
    choice?: ContextChoiceInit,
  ): ContextPlanResponse {
    const result = this.plan(projectId, request, choice);
    try {
      this.deps.stats.injected(
        projectId,
        result.plan.injected.map((d) => d.slug),
        this.now().toISOString(),
      );
    } catch (error) {
      this.deps.log?.(`context: counting a brief failed: ${errorMessage(error)}`);
    }
    return result;
  }

  /** An agent reads a document in full (`get_context`); counted. */
  pull(projectId: string, slug: string): ContextDocContent {
    const loaded = this.load(projectId, slug);
    try {
      this.deps.stats.pulled(projectId, slug, this.now().toISOString());
    } catch (error) {
      this.deps.log?.(`context: counting a read failed: ${errorMessage(error)}`);
    }
    return loaded;
  }
}
