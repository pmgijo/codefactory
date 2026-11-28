import { describe, expect, it } from "vitest";
import {
  ContextDraft,
  type ContextDraftCheck,
  ContextImport,
  ContextImportCheckSubmission,
  ContextImportDraftInput,
  ContextImportList,
  ContextImportPlan,
  ContextImportRequest,
  ContextImportResponse,
  ContextImportView,
  contextImportNeeds,
  EventEnvelope,
  isActiveImportState,
} from "../src";
import { ts } from "./fixtures";

/** The site import (§12.7): its record, what its agents submit, and what waits on a person. */

const check: ContextDraftCheck = {
  verdict: "fail",
  findings: [{ kind: "invented", detail: "No page gives a reason.", quote: "because" }],
  note: "Compared every statement.",
  importId: "i1",
  topicId: "t1",
  round: 1,
  checkedAt: ts,
};

const imp: ContextImport = {
  id: "i1",
  projectId: "p1",
  host: "policies.example",
  request: ContextImportRequest.parse({ url: "https://policies.example/aml/", dir: "policies" }),
  provider: "alpha",
  state: "working",
  reason: null,
  resumeTo: null,
  run: null,
  collectorSessionId: "s1",
  plannerSessionId: "s2",
  attempts: { collect: 0, plan: 0 },
  sessionIds: ["s1", "s2", "s3"],
  pages: [
    {
      id: "p1",
      url: "https://policies.example/aml/cdd",
      title: "CDD",
      chars: 1200,
      hash: "ab12",
      masked: 1,
      truncated: false,
      savedAt: ts,
    },
  ],
  skipped: [{ pageId: "p2", reason: "News" }],
  topics: [
    {
      id: "t1",
      title: "CDD",
      slug: "policies/cdd",
      action: "new",
      pageIds: ["p1"],
      stage: "review",
      run: null,
      writerSessionId: "s3",
      checkerSessionId: "s4",
      round: 1,
      attempts: 0,
      check,
      reason: null,
      failedStage: null,
      decision: null,
      stageSince: ts,
    },
    {
      id: "t2",
      title: "Limits",
      slug: "policies/limits",
      action: "update",
      pageIds: ["p1"],
      stage: "write",
      run: { sessionId: "s3", turns: 0, since: ts },
      writerSessionId: "s3",
      checkerSessionId: null,
      round: 0,
      attempts: 1,
      check: null,
      reason: null,
      failedStage: null,
      decision: null,
      stageSince: ts,
    },
  ],
  createdAt: ts,
  updatedAt: ts,
  finishedAt: null,
};

const spend = { usd: 0.42, tokens: 9000, turns: 3, unpricedTurns: 0 };
const json = <T>(value: T): unknown => JSON.parse(JSON.stringify(value));

describe("context import", () => {
  it("round-trips an import, its view, its list and its event", () => {
    expect(ContextImport.parse(json(imp))).toEqual(imp);
    const view = {
      import: imp,
      spend: { total: spend, collect: spend, plan: spend, topics: { t1: spend } },
      pendingDrafts: ["policies/cdd"],
    };
    expect(ContextImportView.parse(json(view))).toEqual(view);
    const summary = {
      id: "i1",
      host: imp.host,
      url: imp.request.url,
      state: imp.state,
      reason: null,
      pages: 1,
      topics: 2,
      needsYou: 1,
      createdAt: ts,
      updatedAt: ts,
    };
    expect(ContextImportList.parse(json({ imports: [summary] }))).toEqual({ imports: [summary] });
    const started = { status: "started", importId: "i1" };
    expect(ContextImportResponse.parse(started)).toEqual(started);
    const event = EventEnvelope.parse({
      seq: 1,
      sessionId: null,
      ts,
      type: "context.import.updated",
      payload: { import: json(imp) },
    });
    expect(event.type === "context.import.updated" && event.payload.import).toEqual(imp);
  });

  it("fills a request's defaults and refuses what isn't a site, a folder or a budget", () => {
    expect(ContextImportRequest.parse({ url: " https://policies.example/aml/ " })).toEqual({
      url: "https://policies.example/aml/",
      maxPages: 15,
      maxDepth: 1,
      maxAgents: 2,
      budget: { usd: 3 },
    });
    const refused = [
      { url: "file:///etc/passwd" },
      { url: "https://x.example", dir: "../up" },
      { url: "https://x.example", maxPages: 51 },
      { url: "https://x.example", maxAgents: 5 },
      { url: "https://x.example", budget: {} },
      { url: "https://x.example", budget: { usd: 0 } },
    ];
    for (const request of refused) {
      expect(ContextImportRequest.safeParse(request).success, JSON.stringify(request)).toBe(false);
    }
  });

  it("takes a writer's document without a slug or a source, and a failed check with a finding", () => {
    const draft = { title: "CDD", summary: "Four tiers.", keywords: ["kyc"], body: "Text." };
    // Where a draft goes is the plan's to say: a slug or source the writer sends is dropped.
    expect(
      ContextImportDraftInput.parse({ ...draft, slug: "other/place", sourceUrl: "https://x" }),
    ).toEqual(draft);
    expect(ContextImportCheckSubmission.safeParse({ verdict: "fail" }).success).toBe(false);
    expect(ContextImportCheckSubmission.parse({ verdict: "pass" })).toEqual({
      verdict: "pass",
      findings: [],
    });
    const topic = { title: "A", slug: "a/b", action: "new", pageIds: ["p1"] };
    expect(ContextImportPlan.parse({ topics: [topic] })).toEqual({ topics: [topic], skipped: [] });
    for (const bad of [{ slug: "Not A Slug" }, { pageIds: [] }, { action: "replace" }]) {
      const plan = { topics: [{ ...topic, ...bad }] };
      expect(ContextImportPlan.safeParse(plan).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("counts what waits on a person: drafts to review, failed checks, failed topics, a halt", () => {
    const pending = new Set(["policies/cdd"]);
    expect(contextImportNeeds(imp, pending)).toEqual({
      toReview: 1,
      checkFailed: 1,
      failedTopics: 0,
      halted: false,
      total: 1,
    });
    // A draft the person already decided, or one no longer in the folder, doesn't wait.
    expect(contextImportNeeds(imp, new Set()).total).toBe(0);
    const [first, second] = imp.topics;
    if (!first || !second) throw new Error("fixture");
    const decided = { ...imp, topics: [{ ...first, decision: "approved" as const }, second] };
    expect(contextImportNeeds(decided, pending).total).toBe(0);
    const stopped = {
      ...imp,
      state: "stopped" as const,
      topics: [
        first,
        {
          ...second,
          stage: "failed" as const,
          failedStage: "write" as const,
          run: null,
          reason: "No draft",
        },
      ],
    };
    expect(contextImportNeeds(stopped, pending)).toMatchObject({
      failedTopics: 1,
      halted: true,
      total: 3,
    });
    expect(isActiveImportState("working")).toBe(true);
    expect(isActiveImportState("stopped")).toBe(false);
  });

  it("gives a draft no check unless an import checked it", () => {
    const draft = {
      slug: "policies/cdd",
      dir: "policies",
      meta: { title: "CDD" },
      summary: "",
      summaryTokens: 0,
      bodyTokens: 10,
      modifiedAt: ts,
      replaces: false,
    };
    expect(ContextDraft.parse(draft).check).toBeNull();
    expect(ContextDraft.parse({ ...draft, check }).check).toEqual(check);
  });
});
