import type {
  AddBriefSourceRequest,
  BriefSource,
  BriefView,
  RequirementsBrief,
  RequirementsDraft,
} from "@codefactory/contracts";
import { ApiRequestError } from "../http";
import type { RequirementsApi } from "../requirements-api";
import type { MockWorld } from "./world";

/**
 * Requirements briefs in the mock (§12.9): kept in memory. Asking for a draft answers at once
 * with a sample draft, so the page can be tried without an agent.
 */

const now = () => new Date().toISOString();

function sampleDraft(sources: BriefSource[], round: number): RequirementsDraft {
  const s1 = sources[0]?.id ?? "s1";
  const cite = (quote: string, at?: string) => [{ sourceId: s1, quote, ...(at ? { at } : {}) }];
  const req = (
    id: string,
    title: string,
    statement: string,
    extra: Partial<RequirementsDraft["requirements"][number]> = {},
  ): RequirementsDraft["requirements"][number] => ({
    id,
    kind: "functional",
    category: "behaviour",
    title,
    statement,
    rationale: "",
    priority: "must",
    acceptance: [],
    basis: "stated",
    fit: "new",
    codeRefs: [],
    scenarioIds: ["S-1"],
    dependsOn: [],
    sources: cite("we need this", "12:40"),
    status: "proposed",
    edited: false,
    comment: "",
    ...extra,
  });
  return {
    summary:
      "Borrowers can ask for a top-up of their home loan in the app, and most requests are decided without a branch visit.",
    problem:
      "Top-ups take a branch appointment and about two weeks, and a third of borrowers who ask give up before they're decided.",
    goals: [
      {
        id: "G-1",
        text: "Most top-ups requested in the app",
        measure: "70% digital by June",
        sources: cite("70% by June"),
      },
      { id: "G-2", text: "Faster decisions", measure: "", sources: [] },
    ],
    stakeholders: [
      {
        name: "Priya Shah",
        role: "Product owner",
        interest: "Digital share of top-ups",
        sources: cite("by June"),
      },
      {
        name: "Credit risk",
        role: "Approves lending rules",
        interest: "LVR and serviceability",
        sources: [],
      },
    ],
    scenarios: [
      {
        id: "S-1",
        actor: "Borrower",
        title: "Requests a top-up",
        narrative:
          "Opens the loan, chooses Top up, enters an amount and purpose, sees the new repayment, and submits.",
        sources: cite("top-ups in the app"),
      },
    ],
    requirements: [
      req(
        "R-1",
        "Request a top-up in the app",
        "As a borrower, I want to request a top-up from my loan's page, so that I don't need a branch visit.",
        {
          acceptance: [
            "Given an eligible loan, when I request $10,000, then the request is lodged and I see its reference",
            "Given an ineligible loan, when I open Top up, then I see why and who to call",
          ],
          fit: "change",
          codeRefs: ["apps/web/src/loans/loan-page.tsx"],
        },
      ),
      req(
        "R-2",
        "Cap at 80% LVR",
        "The system shall refuse a top-up that takes the loan above 80% LVR.",
        {
          acceptance: [
            "Given a $500k property and a $390k loan, when I ask for $20k, then it is refused with the reason",
          ],
          category: "compliance",
          kind: "non_functional",
        },
      ),
      req("R-3", "Fast decision", "The decision shall be fast.", {
        priority: "should",
        basis: "inferred",
      }),
    ],
    inScope: ["Owner-occupied loans", "Amounts up to $100k"],
    outOfScope: [{ text: "Investment loans", reason: "next release" }],
    questions: [
      {
        id: "Q-1",
        text: "Is the LVR cap 80% or 90%?",
        why: "R-2's limit",
        owner: "Credit risk",
        requirementIds: ["R-2"],
        sources: cite("80%"),
        answer: null,
        answeredAt: null,
      },
    ],
    conflicts: [
      {
        id: "C-1",
        topic: "Maximum LVR",
        positions: [
          { text: "80% (workshop)", sources: cite("80%", "14:02") },
          { text: "90% (Teams chat)", sources: cite("90 is fine") },
        ],
        suggestion: "Ask credit risk; 80% is the policy document's figure.",
      },
    ],
    notes: [
      {
        kind: "decision",
        text: "Top-ups go through the existing lending workflow",
        mitigation: "",
        sources: [],
      },
      {
        kind: "risk",
        text: "Serviceability checks may need data the app doesn't hold",
        mitigation: "A spike with credit risk",
        sources: [],
      },
    ],
    codeFindings: [
      { path: "apps/api/src/loans/limits.ts", note: "Already computes LVR for redraws" },
    ],
    glossary: [
      { term: "LVR", meaning: "Loan to value ratio: the loan divided by the property's value" },
    ],
    round,
    submittedAt: now(),
  };
}

/** What a source reads as in the mock: made-up text for links, files and Teams. */
function mockRead(
  req: AddBriefSourceRequest,
): Pick<BriefSource, "kind" | "title" | "url" | "origin"> & { text: string } {
  switch (req.from) {
    case "text":
      return {
        kind: req.kind,
        title: req.title,
        url: req.url ?? null,
        origin: "pasted",
        text: req.text,
      };
    case "file":
      return {
        kind: req.kind,
        title: req.title,
        url: null,
        origin: "pasted",
        text: `Text of ${req.name}`,
      };
    case "link":
      return {
        kind: "link",
        title: req.title ?? req.url,
        url: req.url,
        origin: "fetched",
        text: `Text of ${req.url}`,
      };
    case "teams":
      return {
        kind: "transcript",
        title: req.title ?? "Teams meeting",
        url: req.joinUrl,
        origin: "teams",
        text: "## Transcript\n\n[00:01] Ana Lee: Checkout must take Apple Pay.\n\n## Meeting chat\n\n[2026-12-06 10:04] Ben Ortiz: and it should be fast",
      };
    case "teams_chat":
      return {
        kind: "chat",
        title: req.title ?? "Teams chat",
        url: null,
        origin: "teams",
        text: "## Chat\n\n[2026-12-06 09:12] Ana Lee: Apple Pay first, then Google Pay.",
      };
    case "confluence":
    case "sharepoint":
      return {
        kind: "document",
        title: req.title ?? (req.from === "confluence" ? "Confluence page" : "SharePoint file"),
        url: req.url,
        origin: req.from,
        text: `Text of ${req.url}`,
      };
  }
}

export function mockRequirementsApi(
  world: MockWorld,
  /** Starts a mock agent session: the analyst, so its chat shows beside the brief. */
  startSession?: (projectId: string, prompt: string, workKey: string) => string,
): RequirementsApi {
  const briefs = new Map<string, RequirementsBrief>();
  const texts = new Map<string, string>();
  const get = (projectId: string, id: string) => {
    const b = briefs.get(id);
    if (!b || b.projectId !== projectId)
      throw new ApiRequestError(404, "brief_not_found", "No such brief");
    return b;
  };
  const view = (b: RequirementsBrief): BriefView => {
    const project = world.snapshot.projects.find((p) => p.id === b.projectId);
    return {
      brief: b,
      findings: b.draft
        ? [
            {
              target: "R-3",
              severity: "warn",
              message: '"fast" can\'t be tested: say how fast, as a number.',
            },
            { target: "R-3", severity: "warn", message: "No acceptance criteria." },
            { target: "C-1", severity: "warn", message: "Sources disagree: Maximum LVR." },
          ]
        : [],
      analyst: b.sessionId ? { sessionId: b.sessionId, status: "idle" } : null,
      working: false,
      progress: [],
      targets: {
        github: project?.kind === "github",
        jira: project?.jira ? project.jira.projectKey : null,
      },
    };
  };
  const put = (b: RequirementsBrief) => {
    const next = { ...b, updatedAt: now() };
    briefs.set(b.id, next);
    return view(next);
  };
  return {
    list: async (projectId) =>
      [...briefs.values()]
        .filter((b) => b.projectId === projectId && !b.archivedAt)
        .map((b) => ({
          id: b.id,
          title: b.title,
          slug: b.slug,
          sources: b.sources.length,
          requirements: b.draft?.requirements.length ?? 0,
          accepted: b.draft?.requirements.filter((r) => r.status === "accepted").length ?? 0,
          openQuestions: b.draft?.questions.filter((q) => !q.answer).length ?? 0,
          workItems: b.workItems.length,
          issues: b.workItems.flatMap((w) => w.issues).length,
          done: 0,
          approvedAt: b.approval?.at ?? null,
          working: false,
          updatedAt: b.updatedAt,
        })),
    create: async (projectId, title) => {
      const b: RequirementsBrief = {
        id: `brief-${briefs.size + 1}`,
        projectId,
        title,
        slug:
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "brief",
        provider: null,
        sessionId: null,
        sources: [],
        draft: null,
        approval: null,
        workItems: [],
        archivedAt: null,
        createdAt: now(),
        updatedAt: now(),
      };
      briefs.set(b.id, b);
      return b;
    },
    view: async (p, id) => view(get(p, id)),
    rename: async (p, id, title) => put({ ...get(p, id), title }),
    archive: async (p, id) => void put({ ...get(p, id), archivedAt: now() }),
    addSource: async (p, id, req) => {
      const b = get(p, id);
      const read = mockRead(req);
      const text = read.text;
      const source: BriefSource = {
        id: `s${b.sources.length + 1}`,
        kind: read.kind,
        title: read.title,
        url: read.url,
        origin: read.origin,
        chars: text.length,
        hash: String(text.length),
        masked: 0,
        truncated: false,
        addedAt: now(),
      };
      texts.set(`${id}/${source.id}`, text);
      return put({ ...b, sources: [...b.sources, source] });
    },
    sourceText: async (_p, id, s) => ({ id: s, text: texts.get(`${id}/${s}`) ?? "" }),
    removeSource: async (p, id, s) => {
      const b = get(p, id);
      return put({ ...b, sources: b.sources.filter((x) => x.id !== s) });
    },
    draft: async (p, id) => {
      const b = get(p, id);
      if (b.sources.length === 0)
        throw new ApiRequestError(400, "brief_no_sources", "Add at least one source first");
      return put({
        ...b,
        sessionId:
          b.sessionId ??
          startSession?.(
            p,
            `Draft the requirements for "${b.title}" from its ${b.sources.length} sources.`,
            `requirements:${b.id}`,
          ) ??
          "mock-analyst",
        draft: sampleDraft(b.sources, (b.draft?.round ?? 0) + 1),
        approval: null,
      });
    },
    updateRequirement: async (p, id, r, req) => {
      const b = get(p, id);
      if (!b.draft) return view(b);
      const requirements = b.draft.requirements.map((x) =>
        x.id === r ? { ...x, ...req, edited: x.edited || !!req.statement } : x,
      );
      return put({ ...b, draft: { ...b.draft, requirements }, approval: null });
    },
    acceptAll: async (p, id) => {
      const b = get(p, id);
      if (!b.draft) return view(b);
      const requirements = b.draft.requirements.map((x) =>
        x.status === "proposed" ? { ...x, status: "accepted" as const } : x,
      );
      return put({ ...b, draft: { ...b.draft, requirements }, approval: null });
    },
    answer: async (p, id, q, answer) => {
      const b = get(p, id);
      if (!b.draft) return view(b);
      const questions = b.draft.questions.map((x) =>
        x.id === q ? { ...x, answer, answeredAt: answer ? now() : null } : x,
      );
      return put({ ...b, draft: { ...b.draft, questions } });
    },
    approve: async (p, id) => {
      const b = get(p, id);
      if (!b.draft) throw new ApiRequestError(409, "brief_no_draft", "There's no draft yet");
      return put({
        ...b,
        approval: {
          at: now(),
          path: `.codefactory/requirements/${b.slug}.md`,
          round: b.draft.round,
        },
      });
    },
    breakdown: async (p, id) => {
      const b = get(p, id);
      return put({
        ...b,
        workItems: [
          {
            id: "W-1",
            kind: "epic",
            title: "Top-ups in the app",
            description: "Request, check and lodge top-ups from the loan page.",
            requirementIds: ["R-1", "R-2"],
            acceptance: [],
            size: "XL",
            dependsOn: [],
            issues: [],
          },
          {
            id: "W-2",
            kind: "story",
            title: "Top-up request form",
            description:
              "Add Top up to the loan page (apps/web/src/loans/loan-page.tsx) with amount and purpose.",
            requirementIds: ["R-1"],
            acceptance: [
              "Given an eligible loan, when I request $10,000, then the request is lodged and I see its reference",
            ],
            size: "M",
            dependsOn: [],
            parentId: "W-1",
            issues: [],
          },
          {
            id: "W-3",
            kind: "story",
            title: "LVR cap on top-ups",
            description: "Reuse apps/api/src/loans/limits.ts to refuse top-ups above the cap.",
            requirementIds: ["R-2"],
            acceptance: [
              "Given a $500k property and a $390k loan, when I ask for $20k, then it is refused with the reason",
            ],
            size: "S",
            dependsOn: ["W-2"],
            parentId: "W-1",
            issues: [],
          },
        ],
      });
    },
    updateItem: async (p, id, i, req) => {
      const b = get(p, id);
      return put({ ...b, workItems: b.workItems.map((w) => (w.id === i ? { ...w, ...req } : w)) });
    },
    removeItem: async (p, id, i) => {
      const b = get(p, id);
      return put({ ...b, workItems: b.workItems.filter((w) => w.id !== i) });
    },
    previewIssues: async (p, id, req) => {
      const b = get(p, id);
      return b.workItems
        .filter((w) => req.itemIds.includes(w.id))
        .map((w) => ({
          itemId: w.id,
          target: req.target,
          type:
            req.target === "jira"
              ? w.kind === "epic"
                ? "Epic"
                : w.kind === "task"
                  ? "Task"
                  : (req.issueType ?? "Story")
              : w.kind,
          title: w.title,
          body: `${w.description}\n\n## Acceptance criteria\n\n${w.acceptance.map((a) => `- [ ] ${a}`).join("\n")}`,
          parentKey: null,
        }));
    },
    createIssues: async (p, id, req) => {
      const b = get(p, id);
      let n = 100;
      const created = req.itemIds.map((itemId) => ({
        itemId,
        key: req.target === "jira" ? `HL-${n}` : `#${n}`,
        url:
          req.target === "jira"
            ? `https://example.atlassian.net/browse/HL-${n++}`
            : `https://github.com/acme/repo/issues/${n++}`,
      }));
      put({
        ...b,
        workItems: b.workItems.map((w) => {
          const c = created.find((x) => x.itemId === w.id);
          return c
            ? {
                ...w,
                issues: [
                  ...w.issues,
                  { target: req.target, key: c.key, url: c.url, createdAt: now() },
                ],
              }
            : w;
        }),
      });
      return { created, failed: [] };
    },
  };
}
