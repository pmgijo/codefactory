import {
  adjustContextPlan,
  type ContextDoc,
  type ContextDocContent,
  ContextDocMeta,
  type ContextDraft,
  type ContextPreview,
  contextDirOf,
  estimateTokens,
  selectContext,
} from "@codefactory/contracts";
import type { ContextApi } from "../context-api";
import { ApiRequestError } from "../http";
import {
  MOCK_CONTEXT_DRAFTS,
  MOCK_CONTEXT_FILES,
  mockSummary,
  parseMockContext,
  serializeMockContext,
} from "./context-files";
import { mockImports } from "./context-imports";

const delay = <T>(value: T, ms = 90): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), ms));

const NO_PREVIEW = { meta: null, summary: "", summaryTokens: 0, bodyTokens: 0 };

/** In-memory context library (§12.7): every project starts with the same few documents. */
export function mockContextApi(
  opts: {
    /** Drafts a project starts with besides the shared ones (the ground-truth survey's). */
    seedDrafts?: (projectId: string) => Record<string, string>;
  } = {},
): ContextApi {
  const files = new Map<string, Map<string, string>>();
  const of = (projectId: string) => {
    let own = files.get(projectId);
    if (!own) {
      own = new Map(Object.entries(MOCK_CONTEXT_FILES));
      files.set(projectId, own);
    }
    return own;
  };
  const toDoc = (slug: string, contents: string): ContextDocContent => {
    const { meta, body } = parseMockContext(contents);
    const summary = mockSummary(meta, body);
    const doc: ContextDoc = {
      slug,
      dir: contextDirOf(slug),
      meta,
      summary,
      summaryTokens: estimateTokens(summary),
      bodyTokens: estimateTokens(body),
      modifiedAt: new Date().toISOString(),
      stats: { timesInjected: 0, timesPulled: 0, lastInjectedAt: null, lastPulledAt: null },
    };
    return { doc, contents, body };
  };
  const docs = (projectId: string) =>
    [...of(projectId)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([slug, text]) => toDoc(slug, text).doc);
  const need = (projectId: string, slug: string) => {
    const text = of(projectId).get(slug);
    if (text === undefined) {
      throw new ApiRequestError(404, "context_not_found", `No context document ${slug}`);
    }
    return text;
  };
  const drafts = new Map<string, Map<string, string>>();
  const draftsOf = (projectId: string) => {
    let own = drafts.get(projectId);
    if (!own) {
      own = new Map(Object.entries({ ...MOCK_CONTEXT_DRAFTS, ...opts.seedDrafts?.(projectId) }));
      drafts.set(projectId, own);
    }
    return own;
  };
  const needDraft = (projectId: string, slug: string) => {
    const text = draftsOf(projectId).get(slug);
    if (text === undefined) {
      throw new ApiRequestError(404, "context_draft_not_found", `No context draft ${slug}`);
    }
    return text;
  };
  const imports = mockImports((projectId) => new Set(draftsOf(projectId).keys()));
  const toDraft = (projectId: string, slug: string, contents: string): ContextDraft => {
    const { stats: _stats, ...doc } = toDoc(slug, contents).doc;
    return {
      ...doc,
      replaces: of(projectId).has(slug),
      check: imports.checkOf(projectId, slug),
    };
  };
  const write = (projectId: string, slug: string, contents: string) => {
    let saved: ContextDocContent;
    try {
      saved = toDoc(slug, contents);
    } catch (error) {
      throw new ApiRequestError(400, "context_invalid", (error as Error).message);
    }
    of(projectId).set(slug, contents);
    return saved;
  };
  return {
    library: async (id) => delay({ dir: ".codefactory/context", docs: docs(id), errors: [] }),
    doc: async (id, slug) => delay(toDoc(slug, need(id, slug))),
    async create(id, req) {
      if (of(id).has(req.slug)) {
        throw new ApiRequestError(409, "context_exists", `${req.slug} already exists`);
      }
      const meta = ContextDocMeta.parse(req.meta);
      return delay(write(id, req.slug, serializeMockContext(meta, req.body ?? "")));
    },
    async save(id, slug, contents) {
      need(id, slug);
      return delay(write(id, slug, contents));
    },
    async remove(id, slug) {
      need(id, slug);
      of(id).delete(slug);
    },
    async markReviewed(id, slug) {
      const { meta, body } = parseMockContext(need(id, slug));
      const next = { ...meta, lastReviewedAt: new Date().toISOString() };
      return delay(write(id, slug, serializeMockContext(next, body)));
    },
    async preview(_id, contents): Promise<ContextPreview> {
      try {
        const { meta, body } = parseMockContext(contents);
        const summary = mockSummary(meta, body);
        return delay({
          meta,
          problem: null,
          summary,
          summaryTokens: estimateTokens(summary),
          bodyTokens: estimateTokens(body),
        });
      } catch (error) {
        return delay({ ...NO_PREVIEW, problem: (error as Error).message });
      }
    },
    plan: async (id, req) => {
      const all = docs(id);
      const now = new Date();
      const chosen = selectContext(all, req, { now });
      const plan = req.choice ? adjustContextPlan(chosen, all, req.choice, now) : chosen;
      return delay({ plan, total: all.length });
    },
    drafts: async (id) =>
      delay({
        dir: ".codefactory/context-drafts",
        drafts: [...draftsOf(id)]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([slug, text]) => toDraft(id, slug, text)),
        errors: [],
      }),
    async draft(id, slug) {
      const contents = needDraft(id, slug);
      return delay({
        draft: toDraft(id, slug, contents),
        contents,
        current: of(id).get(slug) ?? null,
      });
    },
    async approveDraft(id, slug, contents) {
      const text = contents ?? needDraft(id, slug);
      const { meta, body } = (() => {
        try {
          return parseMockContext(text);
        } catch (error) {
          throw new ApiRequestError(400, "context_invalid", (error as Error).message);
        }
      })();
      const reviewed = { ...meta, lastReviewedAt: new Date().toISOString() };
      const saved = write(id, slug, serializeMockContext(reviewed, body));
      draftsOf(id).delete(slug);
      imports.decided(id, slug, "approved");
      return delay(saved);
    },
    async rejectDraft(id, slug) {
      needDraft(id, slug);
      draftsOf(id).delete(slug);
      imports.decided(id, slug, "rejected");
    },
    importSite: imports.importSite,
    imports: imports.imports,
    importView: imports.importView,
    stopImport: imports.stopImport,
    resumeImport: imports.resumeImport,
    retryImportTopic: imports.retryImportTopic,
  };
}
