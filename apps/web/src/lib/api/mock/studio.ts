import {
  StudioDoc,
  type StudioStory,
  type StudioView,
  type VisionResponse,
} from "@codefactory/contracts";
import type { StudioApi } from "../studio-api";
import { sampleBacklog } from "./studio-sample";

/**
 * Product Studio in the mock: one in-memory record per project, so the pages can be tried
 * without a server. The vision is the mock factory's vision file.
 */
export function mockStudioApi(visionOf: (projectId: string) => Promise<VisionResponse>): StudioApi {
  const docs = new Map<string, StudioDoc>();
  const doc = (projectId: string): StudioDoc => {
    const found = docs.get(projectId);
    if (found) return found;
    const at = new Date().toISOString();
    const fresh = StudioDoc.parse({ projectId, createdAt: at, updatedAt: at });
    docs.set(projectId, fresh);
    return fresh;
  };
  const view = async (projectId: string): Promise<StudioView> => {
    const v = await visionOf(projectId);
    return {
      doc: doc(projectId),
      vision: {
        path: v.path,
        exists: v.exists,
        goals: v.parsed.goals.map((title, i) => ({ id: `g${i + 1}`, title })),
      },
      progress: {},
      handoff: { ready: true, reason: null, note: null },
    };
  };
  const change = (projectId: string, f: (d: StudioDoc) => StudioDoc): Promise<StudioView> => {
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
      const v = await change(projectId, (d) =>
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
        sources: [
          ...d.sources,
          {
            ...req,
            id: crypto.randomUUID(),
            readKind: null,
            origin: null,
            url: null,
            chars: 0,
            truncated: false,
            addedAt: now(),
          },
        ],
      })),
    // The mock keeps the request's title and pretends it read it.
    addReadSource: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        sources: [
          ...d.sources,
          {
            id: `s${d.sources.length + 1}`,
            kind: "read",
            title:
              "title" in req && req.title
                ? req.title
                : req.from === "link"
                  ? new URL(req.url).host
                  : "Teams",
            path: "",
            text: "",
            readKind:
              req.from === "text" || req.from === "file"
                ? req.kind
                : req.from === "link"
                  ? "link"
                  : "chat",
            origin:
              req.from === "link" ? "fetched" : req.from.startsWith("teams") ? "teams" : "pasted",
            url: req.from === "link" ? req.url : null,
            chars: req.from === "text" ? req.text.length : 1_200,
            truncated: false,
            addedAt: now(),
          },
        ],
      })),
    removeSource: async (projectId, sourceId) =>
      change(projectId, (d) => ({ ...d, sources: d.sources.filter((s) => s.id !== sourceId) })),
    // The mock's scan finishes at once with a sample backlog.
    runScan: async (projectId, focus) =>
      change(projectId, (d) => {
        const domains = d.domains.length > 0 ? d.domains : sampleBacklog("g1");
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
    view: (projectId) => view(projectId),
    // The mock drafts at once: the paragraph's first sentence, then one goal per sentence.
    draftVision: async (projectId, paragraph) => {
      const sentences = paragraph.split(/(?<=[.!?])\s+/).filter(Boolean);
      const contents = [
        "# Vision",
        "",
        sentences[0] ?? paragraph,
        "",
        "## Goals",
        ...sentences.slice(1, 5).map((s) => `- ${s.replace(/[.!?]$/, "")}`),
        "",
        "## Protected areas",
        "- `**/auth/**`",
        "",
      ].join("\n");
      return change(projectId, (d) => ({
        ...d,
        vision: {
          draft: { paragraph, contents, status: "ready", error: null, updatedAt: now() },
        },
      }));
    },
    discardVision: async (projectId) =>
      change(projectId, (d) => ({ ...d, vision: { draft: null } })),
  };
}
