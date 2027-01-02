import {
  EvalsView,
  STUDIO_CLEARED,
  StudioDoc,
  type StudioLegacyModule,
  type StudioStory,
  type StudioView,
  type VisionResponse,
} from "@codefactory/contracts";
import type { z } from "zod";
import type { StudioApi } from "../studio-api";
import { sampleAreas, sampleCodebase } from "./studio-codebase-sample";
import { sampleBacklog, sampleDebate, sampleEvidence, sampleLegacy } from "./studio-sample";
import { mockVisionTalk } from "./studio-vision";

const MOCK_EVAL_CHECKS = [
  {
    id: "audit",
    label: "Compare audit",
    about: "Whether the compare's verdicts hold against both apps' code.",
  },
  {
    id: "tags",
    label: "Tags",
    about: "Whether old features are tagged with the right product and journey.",
  },
  {
    id: "placing",
    label: "Placing",
    about: "Whether old features are placed on the right capability.",
  },
  { id: "compare", label: "Compare", about: "Whether a compare point is right about the new app." },
  { id: "gaps", label: "Gaps", about: "Whether a gap from gap analysis is real." },
];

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
        changedAt: null,
      },
      legacy: {
        sourceId: doc(projectId).sources.find((x) => x.kind === "legacy")?.id ?? null,
        modules: doc(projectId).sources.some((x) => x.kind === "legacy") ? ["apps/valuation"] : [],
        scans: doc(projectId).legacyScans,
        inventory: legacy.get(projectId) ?? [],
        inventoryVersion: "",
      },
      progress: {},
      handoff: { ready: true, reason: null, note: null, jira: null },
      code: { sourceFiles: 412, lines: 38_000, real: true },
      storage: { record: 48_000, work: 210_000, sources: 96_000 },
      usage: {
        total: { calls: 42, inputTokens: 312_000, outputTokens: 41_000, costUsd: 0.62 },
        month: { calls: 42, inputTokens: 312_000, outputTokens: 41_000, costUsd: 0.62 },
        models: [
          { model: "haiku", calls: 38 },
          { model: "sonnet", calls: 4 },
        ],
      },
    };
  };
  const change = (
    projectId: string,
    f: (d: StudioDoc) => z.input<typeof StudioDoc>,
  ): Promise<StudioView> => {
    docs.set(projectId, StudioDoc.parse({ ...f(doc(projectId)), updatedAt: now() }));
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
  const client: StudioApi = {
    legacyInventory: async (projectId) => {
      const v = await view(projectId);
      return { version: v.legacy.inventoryVersion, inventory: v.legacy.inventory };
    },
    // The mock hands stories over at once, as made-up factory items.
    handStories: async (projectId, storyIds) => {
      const handed: { storyId: string; itemId: string; jiraKey: null }[] = [];
      const v = await change(projectId, (d) =>
        eachStory(d, (s) => {
          if (!storyIds.includes(s.id) || s.status !== "accepted") return s;
          issue += 1;
          const itemId = `item-${issue}`;
          handed.push({ storyId: s.id, itemId, jiraKey: null });
          return { ...s, status: "handed", factoryItemId: itemId, handedAt: now() };
        }),
      );
      return { view: v, handed, failed: [], jiraError: null };
    },
    updateStory: async (projectId, storyId, req) =>
      change(projectId, (d) => eachStory(d, (s) => (s.id === storyId ? { ...s, ...req } : s))),
    setFocus: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        focus: req.focus ? { ...req.focus, proposed: false } : null,
      })),
    restoreScopes: async (projectId, req) => {
      const back = new Map(req.items.map((i) => [i.featureId, i.scope]));
      return changeLegacy(projectId, (m) => ({
        ...m,
        features: m.features.map((f) =>
          back.has(f.id) ? { ...f, scope: back.get(f.id) ?? null } : f,
        ),
      }));
    },
    keepTagGuesses: async (projectId) =>
      change(projectId, (d) => ({ ...d, tagGuessesKept: now() })),
    setScopes: async (projectId, req) => {
      let last: StudioView | undefined;
      for (const item of req.items) last = await client.setScope(projectId, item);
      return last ?? view(projectId);
    },
    setScope: async (projectId, req) => {
      const scope = {
        product: req.shared ? "" : req.product,
        journey: req.shared ? "" : req.journey,
        shared: req.shared,
        confidence: "high" as const,
        confirmed: true,
        flag: null,
      };
      if (req.featureId)
        return changeLegacy(projectId, (m) => ({
          ...m,
          features: m.features.map((f) => (f.id === req.featureId ? { ...f, scope } : f)),
        }));
      return change(projectId, (d) => ({
        ...d,
        domains: d.domains.map((dom) => ({
          ...dom,
          capabilities: dom.capabilities.map((c) =>
            c.id === req.capabilityId ? { ...c, scope } : c,
          ),
        })),
      }));
    },
    markNew: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        domains: d.domains.map((dom) => ({
          ...dom,
          capabilities: dom.capabilities.map((c) =>
            req.capabilityIds.includes(c.id) ? { ...c, newInApp: req.newInApp } : c,
          ),
        })),
      })),
    confirmBuilt: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        domains: d.domains.map((dom) => ({
          ...dom,
          capabilities: dom.capabilities.map((c) =>
            req.capabilityIds.includes(c.id)
              ? {
                  ...c,
                  confirmed: req.answer,
                  ...(req.answer === "no"
                    ? {
                        state: "partial" as const,
                        gap: {
                          impact: "medium" as const,
                          line: "Not fully built yet",
                          goalId: null,
                        },
                      }
                    : {}),
                }
              : c,
          ),
        })),
      })),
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
            use: req.use ?? "needs",
            useNote: req.useNote ?? "",
            id: crypto.randomUUID(),
            readKind: null,
            origin: null,
            url: null,
            chars: 0,
            truncated: false,
            clauses: [],
            checkedAt: null,
            evidence: { status: "done", hash: "mock", count: 2, error: null, at: now() },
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
            use: req.use ?? "needs",
            useNote: req.useNote ?? "",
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
    setSourcePurpose: async (projectId, sourceId, purpose) =>
      change(projectId, (d) => ({
        ...d,
        sources: d.sources.map((s) => (s.id === sourceId ? { ...s, ...purpose } : s)),
      })),
    removeSource: async (projectId, sourceId) =>
      change(projectId, (d) => ({ ...d, sources: d.sources.filter((s) => s.id !== sourceId) })),
    // The mock's synthesis finishes at once: the sample backlog on an empty map, else one change.
    runScan: async (projectId, focus, capabilityId = null) =>
      change(projectId, (d) => {
        const empty = d.domains.length === 0;
        const runId = crypto.randomUUID();
        const evidence = d.evidence.length > 0 ? d.evidence : sampleEvidence(d, now());
        const domains = empty ? sampleBacklog("g1", evidence) : d.domains;
        const scan = {
          id: runId,
          status: "done" as const,
          startedAt: now(),
          finishedAt: now(),
          read: d.sources.map((s) => `${s.title}: 2 pieces of evidence`),
          summary: empty
            ? "Valuation is partly built; site visits are missing."
            : "1 change to review.",
          focus: capabilityId ? "Site visit" : focus,
          counts: { domains: 2, capabilities: 3, epics: 2, stories: 3 },
          debate: sampleDebate(now(), evidence),
          usage: { calls: 12, inputTokens: 84_000, outputTokens: 9_600, costUsd: 0.14 },
          changes: empty ? 0 : 1,
        };
        const changes = empty
          ? d.changes
          : [
              {
                id: crypto.randomUUID(),
                runId,
                op: "add-capability" as const,
                domain: domains[0]?.name ?? "Valuation",
                capabilityId: "c-panel",
                title: "Add capability Valuer panel to Valuation",
                after: "Valuer panel (missing)\nKeep a panel of approved valuers per region.",
                why: "The credit policy names approved valuers; nothing on the map holds them.",
                capability: {
                  id: "c-panel",
                  name: "Valuer panel",
                  summary: "Keep a panel of approved valuers per region.",
                  state: "missing" as const,
                  gap: {
                    impact: "medium" as const,
                    line: "Valuers are picked by hand",
                    goalId: null,
                  },
                },
                evidence: evidence.slice(0, 1).map((e) => e.id),
                debate: scan.debate.slice(0, 3).map((t) => t.id),
              },
              ...d.changes,
            ];
        return { ...d, evidence, domains, changes, scans: [scan, ...d.scans] };
      }),
    mapCodebase: async (projectId) =>
      change(projectId, (d) => ({ ...d, ...sampleCodebase(now()) })),
    setStart: async (projectId, start) => change(projectId, (d) => ({ ...d, start })),
    compareCurrentApp: async (projectId) => change(projectId, (d) => d),
    dropChecklistItem: async (projectId, itemId, dropped) =>
      change(projectId, (d) => ({
        ...d,
        currentApp: d.currentApp && {
          ...d.currentApp,
          items: d.currentApp.items.map((i) => (i.id === itemId ? { ...i, dropped } : i)),
        },
      })),
    clearStudio: async (projectId, what) =>
      change(projectId, (d) =>
        what === "code"
          ? { ...d, codebase: null, appProfiles: [], codeEvidence: null }
          : { projectId, createdAt: d.createdAt, updatedAt: now() },
      ),
    dismissFindings: async (projectId, ids, dismissed) =>
      change(projectId, (d) => {
        const set = new Set(d.dismissed);
        for (const id of ids) {
          if (dismissed) set.add(id);
          else set.delete(id);
        }
        return { ...d, dismissed: [...set] };
      }),
    readEvidence: async (projectId) => view(projectId),
    resumeScan: async (projectId) => view(projectId),
    cancelScan: async (projectId, runId) =>
      change(projectId, (d) => ({
        ...d,
        scans: d.scans.map((s) =>
          s.id === runId ? { ...s, status: "failed" as const, error: "Cancelled." } : s,
        ),
      })),
    // The mock applies an accepted new capability and notes the rest.
    decideChanges: async (projectId, req) =>
      change(projectId, (d) => {
        let domains = d.domains;
        const changes = d.changes.map((c) => {
          if (req.decision === "reopen")
            return req.ids.includes(c.id) && c.resolution === STUDIO_CLEARED
              ? { ...c, status: "pending" as const, resolution: null }
              : c;
          if (!req.ids.includes(c.id) || c.status !== "pending") return c;
          if (req.decision === "accept" && c.op === "add-capability" && c.capability) {
            // Accepting is the yes to the stories it adds.
            const cap = {
              ...c.capability,
              epics: c.capability.epics.map((e) => ({
                ...e,
                stories: e.stories.map((st) =>
                  st.status === "proposed" ? { ...st, status: "accepted" as const } : st,
                ),
              })),
            };
            domains = domains.map((dm, i) =>
              i === 0 ? { ...dm, capabilities: [...dm.capabilities, cap] } : dm,
            );
          }
          return {
            ...c,
            status: req.decision === "accept" ? ("accepted" as const) : ("rejected" as const),
            ...(req.decision === "clear" ? { resolution: STUDIO_CLEARED } : {}),
          };
        });
        return { ...d, domains, changes };
      }),
    // The mock keeps the person's edit (and accepts it when asked), and reworks a change at once.
    editChange: async (projectId, changeId, req) => {
      const v = await change(projectId, (d) => ({
        ...d,
        changes: d.changes.map((c) =>
          c.id === changeId
            ? {
                ...c,
                edited: true,
                original: c.original ?? { title: c.title, after: c.after },
                after: [req.title, req.summary, ...req.acceptanceCriteria.map((a) => `- ${a}`)]
                  .filter(Boolean)
                  .join("\n"),
                ...(c.capability
                  ? { capability: { ...c.capability, name: req.title, summary: req.summary } }
                  : {}),
              }
            : c,
        ),
      }));
      return req.accept
        ? client.decideChanges(projectId, { ids: [changeId], decision: "accept", pick: null })
        : v;
    },
    reworkChange: async (projectId, changeId, note) =>
      change(projectId, (d) => ({
        ...d,
        changes: d.changes.map((c) =>
          c.id === changeId
            ? {
                ...c,
                after: `${c.after ?? ""}\n(Reworked: ${note})`.trim(),
                rework: { note, status: "done" as const, error: null, at: now() },
              }
            : c,
        ),
      })),
    askAboutChange: async (projectId, changeId, question) =>
      change(projectId, (d) => ({
        ...d,
        changes: d.changes.map((c) =>
          c.id === changeId
            ? {
                ...c,
                asks: [
                  ...c.asks,
                  {
                    id: `ask-${c.asks.length + 1}`,
                    question,
                    answer: "Staff would see every member of their own church, not other churches.",
                    status: "done" as const,
                    error: null,
                    at: now(),
                  },
                ],
              }
            : c,
        ),
      })),
    cancelRework: async (projectId, changeId) =>
      change(projectId, (d) => ({
        ...d,
        changes: d.changes.map((c) => (c.id === changeId ? { ...c, rework: null } : c)),
      })),
    addSignal: async (projectId, req) =>
      change(projectId, (d) => ({
        ...d,
        signals: [
          { id: crypto.randomUUID(), ...req, sourceId: null, status: "new" as const, at: now() },
          ...d.signals,
        ],
      })),
    checkSignals: async (projectId) => view(projectId),
    draftSignal: async (projectId, signalId) =>
      change(projectId, (d) => ({
        ...d,
        signals: d.signals.map((g) =>
          g.id === signalId
            ? { ...g, status: "proposed" as const, why: "Drafted in the mock." }
            : g,
        ),
      })),
    dismissSignal: async (projectId, signalId) =>
      change(projectId, (d) => ({
        ...d,
        signals: d.signals.map((g) =>
          g.id === signalId ? { ...g, status: "dismissed" as const } : g,
        ),
      })),
    view: (projectId) => view(projectId),
    // The mock's specialists answer at once, one of them with an objection.
    // The mock's legacy scan finishes at once with one feature on the site visit capability.
    mapLegacy: async (projectId) => {
      const module = "apps/valuation";
      legacy.set(projectId, sampleLegacy(module, now()));
      return change(projectId, (d) => ({
        ...d,
        legacyScans: [{ module, status: "done", startedAt: now(), error: null, hash: "h" }],
        // The mock's new app is read already, so matching runs at once.
        legacyMatch: {
          status: "done",
          basis: "h",
          step: null,
          matched: 1,
          unclear: 0,
          error: null,
          at: now(),
        },
      }));
    },
    retryParity: async (projectId) =>
      change(projectId, (d) => ({
        ...d,
        parity: d.parity.map((p) =>
          p.failed.length ? { ...p, status: "done", failed: [], error: null } : p,
        ),
      })),
    recompareParity: async (projectId) => change(projectId, (d) => d),
    setJobDial: async (projectId, job, req) =>
      change(projectId, (d) => ({ ...d, dials: { ...d.dials, [job]: req } })),
    stopParity: async (projectId) =>
      change(projectId, (d) => ({
        ...d,
        parityPrep: null,
        parity: d.parity.map((p) =>
          p.status === "checking" ? { ...p, status: p.before ?? "failed", before: null } : p,
        ),
      })),
    runParity: async (projectId) =>
      change(projectId, (d) => ({
        ...d,
        parityPrep: null,
        parity: (legacy.get(projectId) ?? [])
          .flatMap((m) => m.features)
          .filter((f) => f.capabilityId && f.treatment !== "retire")
          .map((f) => ({
            capabilityId: f.capabilityId as string,
            status: "done" as const,
            startedAt: now(),
            finishedAt: now(),
            hash: "h",
            error: null,
            failed: [],
            before: null,
            items: [
              {
                id: `${f.id}-1`,
                subject: "Minimum notice for a site visit",
                kind: "rule" as const,
                result: "different" as const,
                legacy: { path: "valuation/visits.ts", line: 12 },
                current: { path: "apps/web/src/visits.ts", line: 40 },
                legacySays: "Books a visit at least 2 working days ahead.",
                currentSays: "Allows a visit the next day.",
                confidence: "high" as const,
                ruleId: null,
              },
              {
                id: `${f.id}-2`,
                subject: "Valuer licence check",
                kind: "validation" as const,
                result: "matches" as const,
                legacy: { path: "valuation/visits.ts", line: 30 },
                current: { path: "apps/web/src/visits.ts", line: 60 },
                legacySays: "Rejects a valuer without a current licence.",
                currentSays: "Rejects a valuer without a current licence.",
                confidence: "high" as const,
                ruleId: null,
              },
            ],
          })),
      })),
    findAreas: (projectId) => change(projectId, (d) => ({ ...d, ...sampleAreas(now()) })),
    updateArea: (projectId, areaId, req) =>
      change(projectId, (d) => ({
        ...d,
        areas: d.areas.map((a) => (a.id === areaId ? { ...a, ...req, edited: true } : a)),
      })),
    analyseArea: (projectId, areaId) =>
      change(projectId, (d) => ({
        ...d,
        areaWork: [
          { areaId, status: "done", files: 40, kept: 12, startedAt: now(), finishedAt: now() },
          ...d.areaWork.filter((w) => w.areaId !== areaId),
        ],
      })),
    // The mock's vision file belongs to the mock factory, which saves it on its own.
    saveVision: async (projectId) => view(projectId),
    undoVisionSave: async (projectId) => view(projectId),
    runHomeCheck: async (projectId) => view(projectId),
    draftGapStories: async (projectId) => view(projectId),
    retagScopes: async (projectId) => view(projectId),
    // The mock has no agents to check results with: evals show as never run.
    evals: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    runEvals: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    markEval: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    draftGold: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    reviewGold: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    importGold: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    reviewMapping: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    confirmMapping: async (projectId) => EvalsView.parse({ projectId, checks: MOCK_EVAL_CHECKS }),
    keepInFocus: async (projectId) => view(projectId),
    setSystems: (projectId, req) =>
      change(projectId, (d) => {
        const asked = new Set(req.items.map((i) => i.system.toLowerCase()));
        const keep = (list: string[]) => list.filter((s) => !asked.has(s.toLowerCase()));
        return {
          ...d,
          changedSystems: [
            ...keep(d.changedSystems),
            ...req.items.filter((i) => i.state === "changed").map((i) => i.system),
          ],
          droppedSystems: [
            ...keep(d.droppedSystems),
            ...req.items.filter((i) => i.state === "dropped").map((i) => i.system),
          ],
          sameSystems: [
            ...keep(d.sameSystems),
            ...req.items.filter((i) => i.state === "same").map((i) => i.system),
          ],
        };
      }),
    setSystem: (projectId, system, changed) =>
      change(projectId, (d) => ({
        ...d,
        changedSystems: [
          ...d.changedSystems.filter((s) => s !== system),
          ...(changed ? [system] : []),
        ],
      })),
    scanLegacy: async (projectId, module) => {
      legacy.set(projectId, sampleLegacy(module, now()));
      return change(projectId, (d) => ({
        ...d,
        legacyScans: [{ module, status: "done", startedAt: now(), error: null, hash: null }],
      }));
    },
    updateLegacyFeatures: async (projectId, req) => {
      let last: StudioView | undefined;
      for (const { featureId, ...rest } of req.items)
        last = await client.updateLegacyFeature(projectId, featureId, rest);
      return last ?? view(projectId);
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
                ...(req.reason !== undefined ? { retireReason: req.reason || null } : {}),
                ...(req.treatment !== undefined && req.treatment !== "retire"
                  ? { retireReason: null }
                  : {}),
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
          ...d.vision,
          draft: { paragraph, contents, status: "ready", error: null, updatedAt: now() },
        },
      }));
    },
    discardVision: async (projectId) =>
      change(projectId, (d) => ({ ...d, vision: { ...d.vision, draft: null } })),
    ...mockVisionTalk(change),
  };
  return client;
}
