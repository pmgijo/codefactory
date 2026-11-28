import {
  type ContextDraftCheck,
  type ContextImport,
  type ContextImportView,
  contextImportNeeds,
} from "@codefactory/contracts";
import type { ContextApi } from "../context-api";
import { ApiRequestError } from "../http";
import { demoImport, MOCK_IMPORT_ID, MOCK_IMPORT_SPEND } from "./context-import-demo";

/**
 * Site imports for the mock client (§12.7): every project has one (`demoImport`). Nothing runs:
 * Stop, Resume and Retry change its state, and its drafts are the mock library's own.
 */

type ImportApi = Pick<
  ContextApi,
  "importSite" | "imports" | "importView" | "stopImport" | "resumeImport" | "retryImportTopic"
>;

export interface MockImports extends ImportApi {
  /** The check of the draft with this slug, if the project's import wrote it. */
  checkOf(projectId: string, slug: string): ContextDraftCheck | null;
  /** A person approved or rejected the draft with this slug. */
  decided(projectId: string, slug: string, decision: "approved" | "rejected"): void;
}

const delay = <T>(value: T, ms = 90): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

/** `pending`: the slugs of a project's drafts still under To review. */
export function mockImports(pending: (projectId: string) => Set<string>): MockImports {
  const byProject = new Map<string, ContextImport>();
  const of = (projectId: string) => {
    let imp = byProject.get(projectId);
    if (!imp) {
      imp = demoImport(projectId);
      byProject.set(projectId, imp);
    }
    return imp;
  };
  const need = (projectId: string, importId: string) => {
    const imp = of(projectId);
    if (imp.id !== importId) {
      throw new ApiRequestError(404, "context_import_not_found", `No context import ${importId}`);
    }
    return imp;
  };
  const change = (projectId: string, next: Partial<ContextImport>) => {
    byProject.set(projectId, { ...of(projectId), ...next, updatedAt: new Date().toISOString() });
  };
  const view = (projectId: string): ContextImportView => {
    const imp = of(projectId);
    const waiting = pending(projectId);
    return {
      import: imp,
      spend: MOCK_IMPORT_SPEND,
      pendingDrafts: imp.topics
        .filter((t) => t.stage === "review" && t.decision === null && waiting.has(t.slug))
        .map((t) => t.slug),
    };
  };
  return {
    checkOf: (projectId, slug) =>
      of(projectId).topics.find((t) => t.slug === slug && t.stage === "review")?.check ?? null,
    decided(projectId, slug, decision) {
      const topics = of(projectId).topics.map((t) => (t.slug === slug ? { ...t, decision } : t));
      change(projectId, { topics });
    },
    // The mock has no agents to read a site: it answers with the import it already shows.
    importSite: async () => delay({ status: "already_running" as const, importId: MOCK_IMPORT_ID }),
    imports: async (projectId) => {
      const imp = of(projectId);
      const summary = {
        id: imp.id,
        host: imp.host,
        url: imp.request.url,
        state: imp.state,
        reason: imp.reason,
        pages: imp.pages.length,
        topics: imp.topics.length,
        needsYou: contextImportNeeds(imp, pending(projectId)).total,
        createdAt: imp.createdAt,
        updatedAt: imp.updatedAt,
      };
      return delay({ imports: [summary] });
    },
    importView: async (projectId, importId) => {
      need(projectId, importId);
      return delay(view(projectId));
    },
    async stopImport(projectId, importId) {
      const imp = need(projectId, importId);
      change(projectId, {
        state: "stopped",
        reason: "Stopped by you",
        resumeTo: "working",
        topics: imp.topics.map((t) => ({ ...t, run: null })),
      });
      return delay(view(projectId));
    },
    async resumeImport(projectId, importId, budget) {
      const imp = need(projectId, importId);
      change(projectId, {
        state: imp.resumeTo ?? "working",
        reason: null,
        resumeTo: null,
        request: budget ? { ...imp.request, budget } : imp.request,
      });
      return delay(view(projectId));
    },
    async retryImportTopic(projectId, importId, topicId) {
      const imp = need(projectId, importId);
      const topics = imp.topics.map((t) =>
        t.id === topicId && t.stage === "failed"
          ? { ...t, stage: "write" as const, reason: null, attempts: 0 }
          : t,
      );
      change(projectId, { topics });
      return delay(view(projectId));
    },
  };
}
