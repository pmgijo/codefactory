import { StudioDoc, type StudioStory, type StudioView } from "@codefactory/contracts";
import type { StudioApi } from "../studio-api";
import { sampleBacklog } from "./studio-sample";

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
  const eachStory = (d: StudioDoc, f: (s: StudioStory) => StudioStory): StudioDoc => ({
    ...d,
    domains: d.domains.map((dm) => ({
      ...dm,
      capabilities: dm.capabilities.map((c) => ({
        ...c,
        epics: c.epics.map((e) => ({ ...e, stories: e.stories.map(f) })),
      })),
    })),
  });
  let issue = 300;
  return {
    // The mock hands stories over at once, with made-up issue numbers.
    handStories: async (projectId, storyIds) => {
      const handed: { storyId: string; number: number; url: string }[] = [];
      const v = change(projectId, (d) =>
        eachStory(d, (s) => {
          if (!storyIds.includes(s.id) || s.status !== "accepted") return s;
          issue += 1;
          const url = `https://github.com/example/loans/issues/${issue}`;
          handed.push({ storyId: s.id, number: issue, url });
          return { ...s, status: "handed", issue: { number: issue, url }, handedAt: now() };
        }),
      );
      return { view: v, handed, failed: [] };
    },
    updateStory: async (projectId, storyId, req) =>
      change(projectId, (d) => eachStory(d, (s) => (s.id === storyId ? { ...s, ...req } : s))),
    decideStories: async (projectId, req) =>
      change(projectId, (d) =>
        eachStory(d, (s) =>
          req.storyIds.includes(s.id) && s.status !== "handed" ? { ...s, status: req.status } : s,
        ),
      ),
    addSource: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        sources: [...d.sources, { ...req, id: crypto.randomUUID(), addedAt: now() }],
      })),
    removeSource: async (projectId, sourceId) =>
      change(projectId, (d) => ({ ...d, sources: d.sources.filter((s) => s.id !== sourceId) })),
    // The mock's scan finishes at once with a sample backlog.
    runScan: async (projectId, focus) =>
      change(projectId, (d) => {
        const domains =
          d.domains.length > 0
            ? d.domains
            : sampleBacklog(d.vision.versions.at(-1)?.goals[0]?.id ?? null);
        const scan = {
          id: crypto.randomUUID(),
          status: "done" as const,
          startedAt: now(),
          finishedAt: now(),
          read: ["Sample scan in the mock"],
          summary: focus
            ? `Scanned ${focus}`
            : "Valuation is partly built; site visits are missing.",
          error: null,
          counts: { domains: 2, capabilities: 3, epics: 2, stories: 3 },
        };
        return { ...d, domains, scans: [scan, ...d.scans] };
      }),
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
