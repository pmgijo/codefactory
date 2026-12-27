import { StudioDoc, type StudioView } from "@codefactory/contracts";
import type { StudioApi } from "../studio-api";

/**
 * Product Studio in the mock: one in-memory record per project, so the pages can be tried
 * without a server.
 */
export function mockStudioApi(): StudioApi {
  const docs = new Map<string, StudioDoc>();
  const doc = (projectId: string): StudioDoc => {
    const found = docs.get(projectId);
    if (found) return found;
    const at = new Date().toISOString();
    const fresh = StudioDoc.parse({ projectId, createdAt: at, updatedAt: at });
    docs.set(projectId, fresh);
    return fresh;
  };
  const view = (projectId: string): StudioView => ({
    doc: doc(projectId),
    progress: {},
    handoff: { ready: true, reason: null, note: null },
  });
  const change = (projectId: string, f: (d: StudioDoc) => StudioDoc): StudioView => {
    docs.set(projectId, { ...f(doc(projectId)), updatedAt: new Date().toISOString() });
    return view(projectId);
  };
  const now = () => new Date().toISOString();
  return {
    view: async (projectId) => view(projectId),
    // The mock drafts at once, from the paragraph's sentences.
    draftVision: async (projectId, paragraph) => {
      const sentences = paragraph.split(/(?<=[.!?])\s+/).filter(Boolean);
      return change(projectId, (d) => ({
        ...d,
        vision: {
          ...d.vision,
          draft: {
            paragraph,
            statement: sentences[0] ?? paragraph,
            goals: sentences.slice(1, 5).map((s, i) => ({
              id: `g${i + 1}`,
              title: s.replace(/[.!?]$/, "").slice(0, 60),
              outcome: "",
              fromSentence: s,
            })),
            status: "ready",
            error: null,
            updatedAt: now(),
          },
        },
      }));
    },
    saveVision: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        vision: {
          ...d.vision,
          draft: d.vision.draft && { ...d.vision.draft, ...req, status: "ready", error: null },
        },
      })),
    discardVision: async (projectId) =>
      change(projectId, (d) => ({ ...d, vision: { ...d.vision, draft: null } })),
    editVision: async (projectId) =>
      change(projectId, (d) => {
        const v = d.vision.versions.at(-1);
        if (!v) return d;
        const { paragraph, statement, goals } = v;
        const draft = {
          paragraph,
          statement,
          goals,
          status: "ready" as const,
          error: null,
          updatedAt: now(),
        };
        return { ...d, vision: { ...d.vision, draft } };
      }),
    approveVision: async (projectId) =>
      change(projectId, (d) => {
        const draft = d.vision.draft;
        if (!draft) return d;
        const version = (d.vision.versions.at(-1)?.version ?? 0) + 1;
        const { paragraph, statement, goals } = draft;
        return {
          ...d,
          vision: {
            draft: null,
            versions: [
              ...d.vision.versions,
              { version, paragraph, statement, goals, approvedAt: now() },
            ],
          },
        };
      }),
  };
}
