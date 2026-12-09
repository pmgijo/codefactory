import {
  type RequirementsBrief,
  type RequirementsDraft,
  RequirementsDraftInput,
  type RequirementsDraftParsed,
  type UpdateRequirementRequest,
} from "@codefactory/contracts";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { draftProblems } from "../src/services/requirements/analyst-tools";
import { requirementsDocument } from "../src/services/requirements/doc";
import { editRequirement, mergeBreakdown, mergeDraft } from "../src/services/requirements/merge";
import { briefProgress } from "../src/services/requirements/progress";
import { briefFindings, canApprove } from "../src/services/requirements/quality";
import { readSource } from "../src/services/requirements/sources";
import {
  captionsToText,
  docxToText,
  fileToText,
  htmlToText,
} from "../src/services/requirements/text";

/** The parts of requirements briefs (§12.9) that are easy to get wrong. */

const at = new Date("2026-12-07T09:00:00.000Z");

const req = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: "functional",
  title: `Requirement ${id}`,
  statement: `As a borrower, I want ${id}, so that I can top up.`,
  priority: "must",
  acceptance: ["Given an eligible loan, when I ask, then it is lodged"],
  basis: "stated",
  sources: [{ sourceId: "s1", quote: "we need it" }],
  ...extra,
});

const input = (requirements: unknown[], extra: Record<string, unknown> = {}) =>
  RequirementsDraftInput.parse({
    summary: "Top-ups in the app.",
    problem: "Top-ups need a branch visit.",
    requirements,
    ...extra,
  }) as RequirementsDraftParsed;

function brief(draft: RequirementsBrief["draft"]): RequirementsBrief {
  return {
    id: "b1",
    projectId: "p1",
    title: "Loan top-up",
    slug: "loan-top-up",
    provider: null,
    sessionId: null,
    sources: [
      {
        id: "s1",
        kind: "transcript",
        title: "Workshop",
        url: null,
        origin: "pasted",
        chars: 100,
        hash: "h",
        masked: 0,
        truncated: false,
        addedAt: at.toISOString(),
      },
    ],
    draft,
    approval: null,
    workItems: [],
    archivedAt: null,
    createdAt: at.toISOString(),
    updatedAt: at.toISOString(),
  };
}

describe("reading sources", () => {
  it("passes the selected chat date range through to the Teams reader", async () => {
    let received: number | undefined;
    const source = await readSource(
      { from: "teams_chat", chatId: "48:notes", lastDays: 7 },
      {
        teamsChat: async (id, lastDays) => {
          expect(id).toBe("48:notes");
          received = lastDays;
          return { title: "Notes", text: "Chat content in the selected range" };
        },
      },
    );
    expect(received).toBe(7);
    expect(source).toMatchObject({ title: "Notes", kind: "chat", origin: "teams" });
  });

  it("turns Teams captions into a transcript with speakers and times", () => {
    const vtt = [
      "WEBVTT",
      "",
      "1",
      "00:12:40.120 --> 00:12:44.000",
      "<v Priya Shah>We need top-ups in the app.</v>",
      "",
      "00:12:44.500 --> 00:12:46.000",
      "<v Priya Shah>By June.</v>",
      "",
      "00:12:47.000 --> 00:12:49.000",
      "<v Sam Lee>Max LVR is 80%.</v>",
    ].join("\n");
    expect(captionsToText(vtt)).toBe(
      "[12:40] Priya Shah: We need top-ups in the app. By June.\n[12:47] Sam Lee: Max LVR is 80%.",
    );
  });

  it("reads a Word document's paragraphs", () => {
    const xml =
      "<w:document><w:body><w:p><w:r><w:t>Scope &amp; goals</w:t></w:r></w:p><w:p><w:r><w:t>Top-ups</w:t></w:r></w:p></w:body></w:document>";
    const docx = zipSync({ "word/document.xml": strToU8(xml) });
    expect(docxToText(docx).trim()).toBe("Scope & goals\nTop-ups");
    expect(() => fileToText("notes.pdf", new Uint8Array([1]))).toThrow(/can't be read yet/);
  });

  it("keeps a page's text and drops its scripts and navigation", () => {
    const page = htmlToText(
      "<html><head><title>Spec</title><script>alert(1)</script></head><body><nav>Home</nav><h1>Rules</h1><p>LVR &lt; 80%</p></body></html>",
    );
    expect(page.title).toBe("Spec");
    expect(page.text).toContain("## Rules");
    expect(page.text).toContain("LVR < 80%");
    expect(page.text).not.toContain("alert");
    expect(page.text).not.toContain("Home");
  });
});

describe("drafts and decisions", () => {
  it("keeps the people's decisions, edits and answers across drafts", () => {
    const first = mergeDraft(
      null,
      input([req("R-1"), req("R-2"), req("R-3")], {
        questions: [{ id: "Q-1", text: "Max LVR?" }],
      }),
      at,
    );
    const edit = (d: RequirementsDraft, id: string, change: UpdateRequirementRequest) => {
      const next = editRequirement(d, id, change);
      if (!next) throw new Error(`no ${id}`);
      return next;
    };
    let draft = edit(first, "R-1", { status: "accepted" });
    draft = edit(draft, "R-2", { statement: "The person's words", status: "accepted" });
    draft = edit(draft, "R-3", { status: "rejected" });
    draft = {
      ...draft,
      questions: draft.questions.map((q) => ({
        ...q,
        answer: "80%",
        answeredAt: at.toISOString(),
      })),
    };

    // The analyst rewrites R-1's statement, rewrites R-2, drops R-3, keeps Q-1.
    const second = mergeDraft(
      draft,
      input(
        [
          req("R-1", { statement: "Changed meaning" }),
          req("R-2", { statement: "Analyst's words" }),
        ],
        {
          questions: [{ id: "Q-1", text: "Max LVR?" }],
        },
      ),
      at,
    );
    const byId = Object.fromEntries(second.requirements.map((r) => [r.id, r]));
    expect(second.round).toBe(2);
    expect(byId["R-1"]?.status).toBe("proposed"); // accepted, but its meaning changed
    expect(byId["R-2"]?.statement).toBe("The person's words");
    expect(byId["R-2"]?.status).toBe("accepted");
    expect(byId["R-3"]?.status).toBe("rejected"); // dropped by the analyst, kept for the decision
    expect(second.questions[0]?.answer).toBe("80%");
  });

  it("refuses a draft with repeated ids or citations of missing sources", () => {
    const parsed = input([req("R-1"), req("R-1", { sources: [{ sourceId: "s9", quote: "" }] })]);
    const problems = draftProblems(brief(null), parsed);
    expect(problems.join(" ")).toMatch(/R-1/);
    expect(problems.join(" ")).toMatch(/s9/);
  });
});

describe("findings", () => {
  it("blocks approval on an accepted must without criteria or an unanswered question it needs", () => {
    const draft = mergeDraft(
      null,
      input([req("R-1", { acceptance: [], statement: "The page shall be fast" }), req("R-2")], {
        questions: [{ id: "Q-1", text: "Max LVR?", requirementIds: ["R-2"] }],
      }),
      at,
    );
    const accepted = {
      ...draft,
      requirements: draft.requirements.map((r) => ({ ...r, status: "accepted" as const })),
    };
    const findings = briefFindings(brief(accepted));
    expect(findings.find((f) => f.target === "R-1" && /fast/.test(f.message))).toBeTruthy();
    expect(findings.find((f) => f.target === "R-1" && f.severity === "block")).toBeTruthy();
    expect(findings.find((f) => f.target === "Q-1")?.severity).toBe("block");
    expect(canApprove(findings)).toBe(false);
  });
});

describe("after approval", () => {
  const approved = () => {
    const draft = mergeDraft(null, input([req("R-1"), req("R-2"), req("R-3")]), at);
    const requirements = draft.requirements.map((r) => ({
      ...r,
      status: r.id === "R-3" ? ("out_of_scope" as const) : ("accepted" as const),
    }));
    return { ...draft, requirements };
  };

  it("writes only accepted requirements, and lists the rest as out of scope", () => {
    const doc = requirementsDocument(brief(approved()), approved(), at);
    expect(doc).toContain("### R-1. Requirement R-1");
    expect(doc).not.toContain("### R-3.");
    expect(doc).toMatch(/## Out of scope\n\n- R-3\. Requirement R-3/);
  });

  it("checks that the breakdown covers every accepted requirement", () => {
    const draft = approved();
    const item = (id: string, requirementIds: string[]) => ({
      id,
      kind: "story" as const,
      title: id,
      description: "Build it",
      requirementIds,
    });
    const missing = mergeBreakdown(draft, [], { items: [item("W-1", ["R-1"])] });
    expect("problems" in missing && missing.problems.join(" ")).toMatch(/R-2/);
    const outside = mergeBreakdown(draft, [], { items: [item("W-1", ["R-1", "R-2", "R-3"])] });
    expect("problems" in outside && outside.problems.join(" ")).toMatch(/R-3/);
    const ok = mergeBreakdown(draft, [], { items: [item("W-1", ["R-1"]), item("W-2", ["R-2"])] });
    expect("items" in ok && ok.items.length).toBe(2);
  });

  it("reports progress from the issues and their pull requests", () => {
    const b = {
      ...brief(approved()),
      workItems: [
        {
          id: "W-1",
          kind: "story" as const,
          title: "One",
          description: "x",
          requirementIds: ["R-1"],
          acceptance: [],
          size: "M" as const,
          dependsOn: [],
          issues: [
            {
              target: "github" as const,
              key: "#5",
              url: "https://github.com/o/r/issues/5",
              createdAt: at.toISOString(),
            },
          ],
        },
        {
          id: "W-2",
          kind: "story" as const,
          title: "Two",
          description: "x",
          requirementIds: ["R-2"],
          acceptance: [],
          size: "M" as const,
          dependsOn: [],
          issues: [
            {
              target: "jira" as const,
              key: "HL-9",
              url: "https://x.atlassian.net/browse/HL-9",
              createdAt: at.toISOString(),
            },
          ],
        },
      ],
    };
    const progress = briefProgress(b, {
      githubIssues: [
        {
          projectId: "p1",
          number: 5,
          title: "One",
          state: "closed",
          url: "https://github.com/o/r/issues/5",
          labels: [],
          author: null,
          body: null,
          comments: 0,
          createdAt: null,
          updatedAt: at.toISOString(),
          closedAt: at.toISOString(),
          sessionIds: [],
        },
      ],
      githubPrs: [],
      jiraTasks: [],
      jiraComplete: false,
    });
    const state = Object.fromEntries(progress.map((p) => [p.requirementId, p.state]));
    expect(state).toEqual({ "R-1": "done", "R-2": "not_started", "R-3": "descoped" });
  });
});
