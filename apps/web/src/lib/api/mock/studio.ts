import {
  StudioDoc,
  type StudioLegacyModule,
  type StudioStory,
  type StudioView,
  type VisionResponse,
} from "@codefactory/contracts";
import type { StudioApi } from "../studio-api";
import { sampleBacklog, sampleLegacy } from "./studio-sample";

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
        qualityBar: v.exists ? v.parsed.qualityBar : [],
      },
      legacy: {
        sourceId: doc(projectId).sources.find((x) => x.kind === "legacy")?.id ?? null,
        modules: doc(projectId).sources.some((x) => x.kind === "legacy") ? ["apps/valuation"] : [],
        scans: doc(projectId).legacyScans,
        inventory: legacy.get(projectId) ?? [],
      },
      progress: {},
      handoff: { ready: true, reason: null, note: null, jira: null },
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
  const legacy = new Map<string, StudioLegacyModule[]>();
  const changeLegacy = (projectId: string, f: (m: StudioLegacyModule) => StudioLegacyModule) => {
    legacy.set(projectId, (legacy.get(projectId) ?? []).map(f));
    return view(projectId);
  };
  return {
    // The mock hands stories over at once, with made-up issue numbers.
    handStories: async (projectId, storyIds) => {
      const handed: { storyId: string; number: number; url: string; jiraKey: null }[] = [];
      const v = await change(projectId, (d) =>
        eachStory(d, (s) => {
          if (!storyIds.includes(s.id) || s.status !== "accepted") return s;
          issue += 1;
          const url = `https://github.com/example/loans/issues/${issue}`;
          handed.push({ storyId: s.id, number: issue, url, jiraKey: null });
          return { ...s, status: "handed", issue: { number: issue, url }, handedAt: now() };
        }),
      );
      return { view: v, handed, failed: [], jiraError: null };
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
            clauses: [],
            checkedAt: null,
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
            clauses: [],
            checkedAt: null,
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
          step: null,
          summary: focus
            ? `Scanned ${focus}`
            : "Valuation is partly built; site visits are missing.",
          error: null,
          counts: { domains: 2, capabilities: 3, epics: 2, stories: 3 },
        };
        return { ...d, domains, scans: [scan, ...d.scans] };
      }),
    view: (projectId) => view(projectId),
    // The mock's specialists answer at once, one of them with an objection.
    // The mock's legacy scan finishes at once with one feature on the site visit capability.
    scanLegacy: async (projectId, module) => {
      legacy.set(projectId, sampleLegacy(module, now()));
      return change(projectId, (d) => ({
        ...d,
        legacyScans: [{ module, status: "done", startedAt: now(), error: null }],
      }));
    },
    updateLegacyFeature: async (projectId, featureId, req) =>
      changeLegacy(projectId, (m) => ({
        ...m,
        features: m.features.map((f) =>
          f.id !== featureId
            ? f
            : {
                ...f,
                ...(req.treatment !== undefined ? { treatment: req.treatment } : {}),
                ...(req.epicId !== undefined ? { epicId: req.epicId } : {}),
                ...(req.capabilityId !== undefined ? { capabilityId: req.capabilityId } : {}),
              },
        ),
      })),
    updateLegacyRule: async (projectId, ruleId, req) =>
      changeLegacy(projectId, (m) => ({
        ...m,
        features: m.features.map((f) => ({
          ...f,
          rules: f.rules.map((r) =>
            r.id !== ruleId
              ? r
              : {
                  ...r,
                  status: req.status,
                  newStatement: req.status === "changed" ? (req.newStatement ?? null) : null,
                  reason: req.status === "retired" ? (req.reason ?? null) : null,
                },
          ),
        })),
      })),
    reviewEpic: async (projectId, epicId) =>
      change(projectId, (d) => ({
        ...d,
        domains: d.domains.map((dm) => ({
          ...dm,
          capabilities: dm.capabilities.map((c) => ({
            ...c,
            epics: c.epics.map((e) =>
              e.id !== epicId
                ? e
                : {
                    ...e,
                    review: {
                      status: "done" as const,
                      startedAt: now(),
                      notes: [
                        {
                          specialist: "experience" as const,
                          verdict: "agree" as const,
                          line: "Brokers can follow these steps.",
                          points: [],
                        },
                        {
                          specialist: "policy" as const,
                          verdict: "object" as const,
                          line: "Credit policy 4.2.1 also needs the valuer's sign-off.",
                          points: ["Story 1 has no criterion for the sign-off."],
                        },
                        {
                          specialist: "codebase" as const,
                          verdict: "concern" as const,
                          line: "Story 2 may repeat the booking module.",
                          points: [],
                        },
                        {
                          specialist: "users" as const,
                          verdict: "agree" as const,
                          line: "The loan officer saves a day per big loan.",
                          points: [],
                        },
                      ],
                      missing: [],
                      error: null,
                    },
                  },
            ),
          })),
        })),
      })),
    // The mock answers at once with two ideas.
    brainstorm: async (projectId, req) =>
      change(projectId, (d) => {
        const round = {
          id: crypto.randomUUID(),
          question: req.question,
          status: "done" as const,
          answer: "- Let brokers do it themselves.\n- Leave reporting for later.",
          epicTitle: "Brokers do it themselves",
          ideas: [
            {
              title: "Broker picks a slot",
              summary: "",
              acceptanceCriteria: ["A slot can be picked"],
              storyId: null,
            },
            {
              title: "Valuer confirms the slot",
              summary: "",
              acceptanceCriteria: ["The broker sees the confirmation"],
              storyId: null,
            },
          ],
          error: null,
          askedAt: now(),
        };
        const has = d.brainstorms.some((b) => b.target.id === req.id);
        const list = has
          ? d.brainstorms
          : [...d.brainstorms, { target: { kind: req.kind, id: req.id }, rounds: [] }];
        return {
          ...d,
          brainstorms: list.map((b) =>
            b.target.id === req.id ? { ...b, rounds: [...b.rounds, round] } : b,
          ),
        };
      }),
    adoptIdeas: async (projectId, req) =>
      change(projectId, (d) => {
        const b = d.brainstorms.find((x) => x.target.id === req.targetId);
        const round = b?.rounds.find((r) => r.id === req.roundId);
        if (!b || !round) return d;
        const stories = req.ideas.flatMap((i) => {
          const idea = round.ideas[i];
          return idea && !idea.storyId
            ? [
                {
                  id: crypto.randomUUID(),
                  title: idea.title,
                  summary: idea.summary,
                  acceptanceCriteria: idea.acceptanceCriteria,
                  status: "proposed" as const,
                  issue: null,
                  handedAt: null,
                  jira: null,
                  fromBrainstorm: true,
                },
              ]
            : [];
        });
        const byTitle = new Map(stories.map((s) => [s.title, s.id]));
        return {
          ...d,
          domains: d.domains.map((dm) => ({
            ...dm,
            capabilities: dm.capabilities.map((c) => {
              if (b.target.kind === "capability" && c.id === b.target.id) {
                const epic = {
                  id: crypto.randomUUID(),
                  title: round.epicTitle,
                  summary: "",
                  source: { kind: "brainstorm" as const, ref: round.id, label: round.question },
                  stories,
                  jira: null,
                  review: null,
                };
                return { ...c, epics: [...c.epics, epic] };
              }
              return {
                ...c,
                epics: c.epics.map((e) =>
                  e.id === b.target.id ? { ...e, stories: [...e.stories, ...stories] } : e,
                ),
              };
            }),
          })),
          brainstorms: d.brainstorms.map((x) =>
            x !== b
              ? x
              : {
                  ...x,
                  rounds: x.rounds.map((r) =>
                    r.id !== round.id
                      ? r
                      : {
                          ...r,
                          ideas: r.ideas.map((i) => ({
                            ...i,
                            storyId: byTitle.get(i.title) ?? i.storyId,
                          })),
                        },
                  ),
                },
          ),
        };
      }),
    clearBrainstorm: async (projectId, targetId) =>
      change(projectId, (d) => ({
        ...d,
        brainstorms: d.brainstorms.filter((b) => b.target.id !== targetId),
      })),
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
