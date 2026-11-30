import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ClarifyTopic,
  type FactoryAnalysisReport,
  type FactoryItem,
  type GithubAuthorAssociation,
  InterviewSubmission,
  type InterviewSubmissionInit,
  pipelineStep,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { unopenedBuilds } from "../src/services/factory/wip";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/** Clarify (§10.1): a feature asks before it is built, and waits only on blocking questions. */

let env: FactoryEnv;
afterEach(() => env?.close());

type Mode = "software_factory" | "dark_factory";
const enable = (mode: Mode = "software_factory", tuning: object = {}) =>
  env.factory.setMode(env.project.id, {
    mode,
    limits: env.project.factoryLimits,
    tuning,
  });
const tick = () => env.factory.tick(env.project.id);
const item = (id: string) => env.factory.data.item(id) as FactoryItem;
const byIssue = (number: number) =>
  env.factory.data.items(env.project.id).find((i) => i.issue?.number === number) as FactoryItem;
const builderOf = (id: string) => env.repo.get(item(id).builderSessionId as string);
const inboxOf = (id: string) => env.inbox.find(`inbox:factory-interview:${id}`);
const toBuilder = (id: string) =>
  env.messages.filter((m) => m.sessionId === item(id).builderSessionId);
const lastComment = () => env.gh.comments.at(-1)?.body ?? "";

/** The topics a test doesn't ask about, not applicable. */
const rest = (asked: string[]) =>
  ClarifyTopic.options
    .filter((t) => !asked.includes(t))
    .map((topic) => ({ topic, status: "not_applicable" as const, note: "Not here" }));

/** One blocking question with a context source, one non-blocking guess. */
const ASKING: InterviewSubmissionInit = {
  checklist: [
    { topic: "surface", status: "question" },
    { topic: "edges", status: "question" },
    ...rest(["surface", "edges"]),
  ],
  questions: [
    {
      topic: "surface",
      text: "Which columns does the export have?",
      options: ["The columns of the invoice table", "Every field of an invoice"],
      blocking: true,
      suggestion: {
        answer: "The columns of the invoice table",
        option: 0,
        source: { kind: "none" },
      },
    },
    {
      topic: "edges",
      text: "What does an empty list export?",
      options: ["A header row only", "Nothing: the button is disabled"],
      blocking: false,
      suggestion: {
        answer: "A header row only",
        option: 0,
        source: { kind: "context", slug: "export/rules" },
      },
    },
  ],
};

const report = (
  interview: InterviewSubmissionInit | null = ASKING,
  decision: FactoryAnalysisReport["decision"] = "implement",
): FactoryAnalysisReport => ({
  decision,
  summary: "No export yet",
  spec: decision === "implement" ? "An Export button that downloads the list as CSV" : undefined,
  acceptanceCriteria: decision === "implement" ? ["Export downloads a CSV"] : undefined,
  interview: interview ? InterviewSubmission.parse(interview) : undefined,
});

/** A feature with a builder at work on it. */
async function feature(labels: string[] = ["enhancement"]): Promise<string> {
  const issue = env.gh.openIssue({
    projectId: env.project.id,
    title: "Export invoices as CSV",
    author: "codefactory",
    labels,
  });
  await tick();
  return byIssue(issue.number).id;
}

async function submit(id: string, r: FactoryAnalysisReport = report()) {
  const res = await env.factory.submitAnalysis(builderOf(id), r);
  await env.setStatus(builderOf(id).id, "idle");
  return res;
}

/** A reply on the item's issue from `author` (a trusted collaborator unless `association` says). */
function reply(
  id: string,
  body: string,
  author = "ana",
  association: GithubAuthorAssociation = "collaborator",
) {
  env.gh.comments.push({ number: item(id).issue?.number ?? 0, body, author, association });
}

function setUp(mode: Mode = "software_factory", tuning: object = {}) {
  env = createFactoryEnv();
  env.contextSlugs = ["export/rules"];
  enable(mode, tuning);
}

describe("the analyst's interview is checked before anything is recorded", () => {
  it("refuses an analysis without one, a topic left out, or a source that doesn't exist", async () => {
    setUp();
    const id = await feature();
    await expect(env.factory.submitAnalysis(builderOf(id), report(null))).rejects.toMatchObject({
      code: "interview_missing",
    });
    const missing = { ...ASKING, checklist: (ASKING.checklist ?? []).slice(1) };
    await expect(env.factory.submitAnalysis(builderOf(id), report(missing))).rejects.toThrow(
      /Topic `surface` is missing/,
    );
    env.contextSlugs = [];
    await expect(env.factory.submitAnalysis(builderOf(id), report())).rejects.toThrow(
      /No context document `export\/rules`/,
    );
    expect(item(id)).toMatchObject({ investigation: null, interview: null });
  });

  it("checks a file in the builder's worktree, a vision heading and an earlier answer", async () => {
    setUp();
    const id = await feature();
    const asked: string[] = [];
    env.runnerAnswers["fs.stat"] = (c) => {
      const path = (c as unknown as { path: string }).path;
      asked.push(path);
      return path === "src/export.ts" ? { exists: true, kind: "file", size: 1 } : { exists: false };
    };
    mkdirSync(join(env.project.path, ".codefactory"), { recursive: true });
    writeFileSync(
      join(env.project.path, ".codefactory/VISION.md"),
      "# Vision\n\n## Users\n\nAccountants\n",
    );
    const settled = (source: object) => ({
      checklist: [{ topic: "surface", status: "settled", source }, ...rest(["surface"])],
      questions: [],
    });
    const fails = async (source: object, message: RegExp) =>
      expect(
        env.factory.submitAnalysis(
          builderOf(id),
          report(settled(source) as InterviewSubmissionInit),
        ),
      ).rejects.toThrow(message);
    await fails({ kind: "file", path: "src/missing.ts" }, /No file `src\/missing.ts`/);
    await fails({ kind: "file", path: "../outside" }, /isn't a path inside the repository/);
    await fails({ kind: "vision", section: "Pricing" }, /no section `Pricing`/);
    await fails({ kind: "answer", itemId: "nope", questionId: "q1" }, /No answered question/);
    await fails({ kind: "ground_truth", slug: "export/rules" }, /No ground-truth document/);
    expect(asked).toEqual(["src/missing.ts"]);
    // A file that exists and a heading of the vision check out: nothing asked, nothing waits.
    const ok = await submit(
      id,
      report(settled({ kind: "vision", section: "users" }) as InterviewSubmissionInit),
    );
    expect(ok.next).toMatch(/Implement feature/);
    expect(item(id).interview).toMatchObject({ state: "closed", closedBy: "no_wait" });
  });
});

describe("a software factory waits at Clarify for blocking questions", () => {
  it("posts the questions once, holds the item without nudges or room, then resumes on the form", async () => {
    setUp();
    const id = await feature();
    const res = await submit(id);
    expect(res.next).toMatch(/questions are on the issue and wait for answers/);
    expect(item(id).interview).toMatchObject({ state: "open", next: "implement" });
    expect(pipelineStep(item(id))).toBe("clarify");
    const posted = env.gh.comments.filter((c) => c.body.includes("before building this"));
    expect(posted).toHaveLength(1);
    expect(posted[0]?.body).toMatch(
      /1\. \*\*Which columns does the export have\?\*\* _\(blocking\)_/,
    );
    expect(posted[0]?.body).toContain("   B. Every field of an invoice");
    expect(posted[0]?.body).toMatch(/Suggested: A, A header row only _\(context: export\/rules\)_/);
    expect(inboxOf(id)).toMatchObject({ status: "open", kind: "interview", notify: "needs_you" });
    // No room under the PRs-open limit, no pull request, no nudge, no failure past the grace.
    expect(unopenedBuilds(env.factory.ctx, env.project.id)).toBe(0);
    expect(() => env.factory.assertMayOpenPr(builderOf(id).id)).toThrow(/wait for answers/);
    const before = env.messages.length;
    for (let i = 0; i < 3; i++) {
      env.clock.offsetMs += 30 * 60_000;
      await tick();
    }
    expect(env.messages.length).toBe(before);
    expect(item(id)).toMatchObject({
      stage: "building",
      note: "Waiting for answers to its questions",
    });
    const status = await env.factory.status(env.project.id);
    expect(status.inProgress.find((w) => w.id === id)).toMatchObject({
      step: "clarify",
      interview: { open: 2, blocking: 1, held: true },
    });
    const digest = await env.factory.digestNow(env.project.id);
    expect(digest.waiting.find((w) => w.itemId === id)?.title).toMatch(
      /Answer 2 questions \(23 h left\)/,
    );

    // The person answers the blocking one; the other takes its sourced suggestion.
    const asked = item(id).interview?.askedAt;
    await env.factory.answerInterview(env.project.id, id, {
      answers: [{ questionId: "q1", option: 1 }],
      restFromContext: false,
      version: asked,
    });
    expect(item(id).interview).toMatchObject({ state: "closed", closedBy: "answered" });
    expect(item(id).interview?.questions.map((q) => q.answer?.by)).toEqual(["user", "context"]);
    expect(inboxOf(id)?.status).toBe("resolved");
    await tick();
    const sent = toBuilder(id);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toMatch(/Implement feature/);
    expect(sent[0]?.text).toContain("B: Every field of an invoice (a person)");
    expect(pipelineStep(item(id))).toBe("implement");
    // Nothing was assumed: the pull request gets no Assumptions section.
    expect(env.factory.pullRequestSections(builderOf(id).id)).toEqual([]);
  });

  it("refuses answers to questions asked again since they were shown", async () => {
    setUp();
    const id = await feature();
    await submit(id);
    await expect(
      env.factory.answerInterview(env.project.id, id, {
        answers: [{ questionId: "q1", option: 0 }],
        restFromContext: false,
        version: "2020-01-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ code: "interview_changed" });
    await expect(
      env.factory.answerInterview(env.project.id, id, {
        answers: [{ questionId: "q1", option: 5 }],
        restFromContext: false,
      }),
    ).rejects.toMatchObject({ code: "unknown_option" });
  });

  it("goes on without waiting when nothing is blocking", async () => {
    setUp();
    const id = await feature();
    const one = { ...ASKING, questions: [{ ...(ASKING.questions ?? [])[0], blocking: false }] };
    const res = await submit(
      id,
      report({
        ...one,
        checklist: [{ topic: "surface", status: "question" }, ...rest(["surface"])],
      } as InterviewSubmissionInit),
    );
    expect(res.next).toMatch(/Implement feature/);
    expect(item(id).interview).toMatchObject({ state: "closed", closedBy: "no_wait" });
    expect(lastComment()).toMatch(/Nothing here is blocking, so the factory goes on now/);
    // The loop sends nothing more: the answer to the call was the next step.
    await tick();
    expect(toBuilder(id).some((m) => /Implement feature/.test(m.text))).toBe(false);
  });
});

describe("answers from issue replies", () => {
  it("reads a trusted `1: B` reply by code and never an untrusted one", async () => {
    setUp();
    const id = await feature();
    await submit(id);
    reply(id, "1: A", "mallory", "none");
    await tick();
    expect(item(id).interview?.state).toBe("open");
    expect(item(id).interview?.readings).toEqual([]);
    env.clock.offsetMs += 2 * 60_000;
    reply(id, "1: B\n2: a header row and a total");
    await tick();
    const iv = item(id).interview;
    expect(iv?.state).toBe("closed");
    expect(iv?.questions.map((q) => [q.answer?.text, q.answer?.by, q.answer?.login])).toEqual([
      ["Every field of an invoice", "user", "ana"],
      ["a header row and a total", "user", "ana"],
    ]);
    expect(iv?.readings).toMatchObject([
      { by: "code", understood: "1 B, 2 a header row and a total" },
    ]);
  });

  it("never reads a reply from the account CodeFactory posts as, which its agents use too", async () => {
    setUp();
    const id = await feature();
    await submit(id);
    // An agent's `gh` comments as the viewer: not a person's answer, whatever its trust.
    reply(id, "1: B", "CodeFactory", "owner");
    await tick();
    expect(item(id).interview).toMatchObject({ state: "open", readings: [] });
    expect(item(id).interview?.questions[0]?.answer).toBeNull();
    expect(env.gh.comments.find((c) => c.body.includes("before building this"))?.body).toMatch(
      /reply here if you're a trusted maintainer other than the account CodeFactory posts as/,
    );
    // The same reply from another trusted person answers.
    env.clock.offsetMs += 61_000;
    reply(id, "1: B", "lee", "member");
    await tick();
    expect(item(id).interview?.questions[0]?.answer).toMatchObject({ login: "lee", option: 1 });
    expect(item(id).interview?.state).toBe("closed");
  });

  it("maps a looser reply with the utility model and says what it understood", async () => {
    setUp();
    const id = await feature();
    await submit(id);
    const prompts: string[] = [];
    env.model = async (_system, prompt) => {
      prompts.push(prompt);
      return '{"answers":[{"question":1,"option":"B"}]}';
    };
    reply(id, "Every field please, the accountants want all of it");
    await tick();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("<reply>\nEvery field please");
    expect(item(id).interview?.questions[0]?.answer).toMatchObject({ option: 1, via: "issue" });
    expect(env.gh.comments.some((c) => c.body.startsWith("Understood as: 1 B."))).toBe(true);
    // Its own comments are never read as answers.
    expect(item(id).interview?.readings).toHaveLength(1);
  });

  it("asks GitHub only for comments updated since the last read", async () => {
    setUp();
    const id = await feature();
    await submit(id);
    const posted = item(id).interview?.postedAt;
    env.gh.issueCommentReads = [];
    await tick();
    expect(env.gh.issueCommentReads.at(-1)).toMatchObject({ afterId: null, since: posted });
    env.clock.offsetMs += 61_000;
    const edited = "2026-11-30T12:00:00.000Z";
    env.gh.comments.push({
      number: item(id).issue?.number ?? 0,
      body: "Thinking about it",
      author: "ana",
      association: "collaborator",
      updatedAt: edited,
    });
    await tick();
    const after = item(id).interview;
    expect(after?.repliesSince).toBe(edited);
    env.clock.offsetMs += 61_000;
    await tick();
    // The second read asks from the newest update read, after the newest comment read.
    expect(env.gh.issueCommentReads.at(-1)).toMatchObject({
      afterId: after?.lastCommentId,
      since: edited,
    });
  });

  it("reads replies at most once a minute", async () => {
    setUp();
    const id = await feature();
    await submit(id);
    await tick();
    const reads = env.gh.comments.length;
    reply(id, "1: A");
    await tick();
    expect(item(id).interview?.state).toBe("open");
    expect(env.gh.comments.length).toBe(reads + 1);
    env.clock.offsetMs += 61_000;
    await tick();
    expect(item(id).interview?.state).toBe("closed");
  });
});

describe("the wait runs out, and assumptions follow the work", () => {
  it("assumes after the project's hours, tells the issue, and lists them in the pull request", async () => {
    setUp("software_factory", { interviewWaitHours: 2 });
    const id = await feature();
    await submit(id);
    env.clock.offsetMs += 2 * 3_600_000 + 1;
    await tick();
    const iv = item(id).interview;
    expect(iv).toMatchObject({ state: "closed", closedBy: "timeout" });
    expect(iv?.questions.map((q) => q.answer?.by)).toEqual(["assumption", "context"]);
    expect(env.gh.comments.some((c) => /The wait for answers ran out/.test(c.body))).toBe(true);
    expect(toBuilder(id).at(-1)?.text).toContain("an assumption nobody confirmed");
    const [assumptions] = env.factory.pullRequestSections(builderOf(id).id);
    expect(assumptions).toMatch(/^## Assumptions/);
    expect(assumptions).toContain("**Which columns does the export have?** Assumed: The columns");
    expect(assumptions).not.toContain("empty list");
  });

  it("sends a late answer to the builder while the work is open", async () => {
    setUp("software_factory", { interviewWaitHours: 1 });
    const id = await feature();
    await submit(id);
    env.clock.offsetMs += 3_600_001;
    await tick();
    const sent = toBuilder(id).length;
    await env.factory.answerInterview(env.project.id, id, {
      answers: [{ questionId: "q1", text: "Every field" }],
      restFromContext: false,
    });
    expect(item(id).interview?.questions[0]?.answer).toMatchObject({ by: "user", late: true });
    expect(toBuilder(id)).toHaveLength(sent + 1);
    expect(toBuilder(id).at(-1)?.text).toMatch(/\*\*Revise\*\*[\s\S]*Every field/);
    // A person's answer can't be replaced that way.
    await expect(
      env.factory.answerInterview(env.project.id, id, {
        answers: [{ questionId: "q1", option: 0 }],
        restFromContext: false,
      }),
    ).rejects.toMatchObject({ code: "already_answered" });
  });
});

describe("a dark factory answers at once", () => {
  it("takes every suggestion and flags an unsourced answer to a blocking question", async () => {
    setUp("dark_factory");
    const id = await feature();
    const res = await submit(id);
    expect(res.next).toMatch(/Implement feature/);
    expect(item(id).interview).toMatchObject({ state: "closed", closedBy: "unattended" });
    expect(item(id).interview?.questions.map((q) => [q.answer?.by, q.answer?.flagged])).toEqual([
      ["assumption", true],
      ["context", false],
    ]);
    const flagged = env.inbox
      .list({ projectId: env.project.id })
      .filter((i) => i.id.startsWith("inbox:factory-decision:"));
    expect(flagged).toMatchObject([{ notify: "needs_you", priority: "high" }]);
    expect(inboxOf(id)).toBeUndefined();
  });
});

describe("needs_info no longer stops an item", () => {
  it("waits for its answers, then asks for the analysis again, once", async () => {
    setUp();
    const id = await feature();
    const res = await submit(id, report(ASKING, "needs_info"));
    expect(res.next).toMatch(/wait for answers/);
    expect(item(id)).toMatchObject({ stage: "building", investigation: null });
    expect(item(id).interview).toMatchObject({
      state: "open",
      next: "reanalyze",
      summary: "No export yet",
    });
    await env.factory.answerInterview(env.project.id, id, {
      answers: [{ questionId: "q1", suggestion: true }],
      restFromContext: true,
    });
    await tick();
    expect(toBuilder(id).at(-1)?.text).toMatch(/\*\*Analyze again\*\*/);
    expect(pipelineStep(item(id))).toBe("analyze");
    // A second `needs_info` is refused; `implement` needs no new interview.
    await expect(
      env.factory.submitAnalysis(builderOf(id), report(null, "needs_info")),
    ).rejects.toMatchObject({ code: "needs_info_refused" });
    const built = await submit(id, report(null));
    expect(built.next).toMatch(/Implement feature/);
    expect(item(id).investigation?.outcome).toBe("implement");
  });

  it("needs a blocking question", async () => {
    setUp();
    const id = await feature();
    const none = {
      ...ASKING,
      questions: (ASKING.questions ?? []).map((q) => ({ ...q, blocking: false })),
    };
    await expect(
      env.factory.submitAnalysis(
        builderOf(id),
        report(none as InterviewSubmissionInit, "needs_info"),
      ),
    ).rejects.toThrow(/needs at least one blocking question/);
  });
});

describe("the mechanical mark", () => {
  it("is set by a person before the work starts, and skips the interview", async () => {
    setUp();
    env.factory.setMode(env.project.id, {
      mode: "software_factory",
      limits: { ...env.project.factoryLimits, maxConcurrentSessions: 1 },
      tuning: {},
    });
    const busy = await feature();
    const issue = env.gh.openIssue({
      projectId: env.project.id,
      title: "Rename Invoice to Bill",
      author: "codefactory",
      labels: ["enhancement"],
    });
    await tick();
    const id = byIssue(issue.number).id;
    expect(item(id).stage).toBe("backlog");
    const marked = await env.factory.setMechanical(env.project.id, id, { mechanical: true });
    expect(marked.mechanical).toMatchObject({ by: "user", login: "codefactory", clearedAt: null });
    await expect(
      env.factory.setMechanical(env.project.id, busy, { mechanical: true }),
    ).rejects.toMatchObject({ code: "item_started" });
    await submit(busy, report(null, "out_of_scope"));
    await tick();
    expect(item(id).stage).toBe("building");
    const res = await submit(id, report(null));
    expect(res.next).toMatch(/Implement feature/);
    expect(item(id).interview).toBeNull();
    expect(env.factory.pullRequestSections(builderOf(id).id)).toEqual([
      "Marked mechanical by @codefactory: built without an interview.",
    ]);
  });

  it("comes from the issue's label, and the analyst can hand it back", async () => {
    setUp();
    const id = await feature(["enhancement", "codefactory-mechanical"]);
    expect(item(id).mechanical).toMatchObject({ by: "label" });
    const back = await env.factory.submitAnalysis(builderOf(id), {
      decision: "needs_clarify",
      summary: "It changes what users see",
    });
    expect(back.next).toMatch(/runs Clarify after all/);
    expect(item(id).mechanical).toMatchObject({ clearedReason: "It changes what users see" });
    expect(lastComment()).toMatch(/not mechanical after all/);
    // Now it asks, like any feature.
    await expect(env.factory.submitAnalysis(builderOf(id), report(null))).rejects.toMatchObject({
      code: "interview_missing",
    });
    await submit(id);
    expect(pipelineStep(item(id))).toBe("clarify");
    // The hand-back is only for a mark that holds.
    await expect(
      env.factory.submitAnalysis(builderOf(id), { decision: "needs_clarify", summary: "x" }),
    ).rejects.toMatchObject({ code: "not_mechanical" });
  });
});
