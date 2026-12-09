import { describe, expect, it } from "vitest";
import {
  AddBriefSourceRequest,
  EventEnvelope,
  RequirementsBrief,
  RequirementsDraftInput,
  TeamsSettings,
  teamsConfigured,
  teamsScopes,
  WorkBreakdownInput,
} from "../src";

const at = "2026-12-07T09:00:00.000Z";

const draftInput = {
  summary: "Customers top up a home loan from the app.",
  problem: "Top-ups take a branch visit and two weeks.",
  goals: [{ id: "G-1", text: "Top-ups in the app", measure: "70% of top-ups digital by June" }],
  requirements: [
    {
      id: "R-1",
      kind: "functional",
      title: "Request a top-up",
      statement: "As a borrower, I want to request a top-up in the app, so that I skip the branch.",
      priority: "must",
      acceptance: ["Given an eligible loan, when I request $10k, then the request is lodged"],
      basis: "stated",
      sources: [{ sourceId: "s1", quote: "we need top-ups in the app", at: "12:40" }],
    },
  ],
  questions: [{ id: "Q-1", text: "What is the maximum LVR?", owner: "Credit" }],
};

describe("requirements contracts", () => {
  it("fills a draft's defaults", () => {
    const parsed = RequirementsDraftInput.parse(draftInput);
    expect(parsed.requirements[0]?.fit).toBe("unknown");
    expect(parsed.requirements[0]?.category).toBe("behaviour");
    expect(parsed.conflicts).toEqual([]);
  });

  it("refuses a draft requirement without an R- id or with no requirements", () => {
    const bad = { ...draftInput, requirements: [{ ...draftInput.requirements[0], id: "REQ1" }] };
    expect(RequirementsDraftInput.safeParse(bad).success).toBe(false);
    expect(RequirementsDraftInput.safeParse({ ...draftInput, requirements: [] }).success).toBe(
      false,
    );
  });

  it("round-trips a brief through its event", () => {
    const draft = RequirementsDraftInput.parse(draftInput);
    const brief = RequirementsBrief.parse({
      id: "b1",
      projectId: "p1",
      title: "Loan top-up",
      slug: "loan-top-up",
      provider: "claude",
      sessionId: "s-1",
      sources: [
        {
          id: "s1",
          kind: "transcript",
          title: "Workshop",
          url: null,
          origin: "pasted",
          chars: 10,
          hash: "h",
          masked: 0,
          truncated: false,
          addedAt: at,
        },
      ],
      draft: {
        ...draft,
        requirements: draft.requirements.map((r) => ({ ...r, status: "accepted" })),
        questions: draft.questions.map((q) => ({ ...q, answer: "80%", answeredAt: at })),
        round: 1,
        submittedAt: at,
      },
      approval: { at, path: ".codefactory/requirements/loan-top-up.md", round: 1 },
      workItems: WorkBreakdownInput.parse({
        items: [
          {
            id: "W-1",
            kind: "story",
            title: "Top-up form",
            description: "A form",
            requirementIds: ["R-1"],
          },
        ],
      }).items.map((i) => ({
        ...i,
        issues: [
          {
            target: "jira",
            key: "HL-9",
            url: "https://x.atlassian.net/browse/HL-9",
            createdAt: at,
          },
        ],
      })),
      createdAt: at,
      updatedAt: at,
    });
    const event = EventEnvelope.parse({
      seq: 1,
      type: "requirements.brief.updated",
      sessionId: null,
      ts: at,
      payload: { brief },
    });
    expect(JSON.parse(JSON.stringify(event))).toEqual(event);
    expect(RequirementsBrief.parse(JSON.parse(JSON.stringify(brief)))).toEqual(brief);
  });

  it("takes text, files, links and Teams meetings, and nothing from Jira", () => {
    expect(AddBriefSourceRequest.safeParse({ from: "jira", key: "HL-42" }).success).toBe(false);
    const teams = {
      from: "teams",
      joinUrl: "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0",
    };
    expect(AddBriefSourceRequest.parse(teams)).toEqual(teams);
    expect(
      AddBriefSourceRequest.safeParse({ from: "teams", joinUrl: "https://evil.example/meet" })
        .success,
    ).toBe(false);
    expect(AddBriefSourceRequest.safeParse({ from: "teams", joinUrl: "" }).success).toBe(false);
    expect(
      AddBriefSourceRequest.parse({ from: "link", url: "https://example.com/spec" }).from,
    ).toBe("link");
    expect(
      AddBriefSourceRequest.safeParse({ from: "text", kind: "jira", title: "x", text: "y" })
        .success,
    ).toBe(false);
  });

  it("round-trips an optional valid Teams chat date range", () => {
    const request = { from: "teams_chat", chatId: "48:notes", lastDays: 30 };
    expect(AddBriefSourceRequest.parse(JSON.parse(JSON.stringify(request)))).toEqual(request);
    for (const lastDays of [0, -1, 1.5, 36_501]) {
      expect(AddBriefSourceRequest.safeParse({ ...request, lastDays }).success).toBe(false);
    }
    expect(AddBriefSourceRequest.parse({ from: "teams_chat", chatId: "48:notes" })).toEqual({
      from: "teams_chat",
      chatId: "48:notes",
    });
  });
});

describe("Teams settings", () => {
  it("is off by default and checks the tenant and app id", () => {
    const off = TeamsSettings.parse({});
    expect(off).toEqual({
      connection: "registered",
      tenantId: "",
      clientId: "",
      transcripts: true,
    });
    expect(teamsConfigured(off)).toBe(false);
    const on = TeamsSettings.parse({
      tenantId: "acme.com",
      clientId: "11111111-2222-3333-4444-555555555555",
    });
    expect(TeamsSettings.parse(JSON.parse(JSON.stringify(on)))).toEqual(on);
    expect(teamsConfigured(on)).toBe(true);
    const web = TeamsSettings.parse({ connection: "teams_web" });
    expect(TeamsSettings.parse(JSON.parse(JSON.stringify(web)))).toEqual(web);
    expect(teamsConfigured(web)).toBe(true);
    expect(TeamsSettings.safeParse({ clientId: "not-a-guid" }).success).toBe(false);
    expect(TeamsSettings.safeParse({ tenantId: "acme.com/evil" }).success).toBe(false);
    expect(teamsScopes({ transcripts: false })).not.toContain("OnlineMeetingTranscript.Read.All");
  });
});
