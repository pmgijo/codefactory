import { z } from "zod";
import { Id, ProviderId, Timestamp } from "./common";
import { ContextSlug } from "./context";
import { ContextCheckFinding, ContextDraftCheck, ContextDraftSubmission } from "./context-drafts";

/**
 * The site import (§12.7): a staged pipeline that turns a website into context drafts. Server
 * code drives it, one agent session per piece of work:
 *
 * 1. **Collect**: one session reads the site in its browser; the server stores each page's text.
 * 2. **Plan**: one session groups the pages into topics, each a new document or an update.
 * 3. **Write**: one session per topic writes a draft from that topic's pages only.
 * 4. **Check**: another session per topic compares the draft with those pages. A failed check
 *    goes back to the writer once.
 * 5. **To review**: the draft waits for a person (`context-drafts.ts`), with its check result.
 *
 * The record below is the whole state of one import. It is persisted as
 * `context.import.updated` events and projected into `context_imports`, so an import survives a
 * restart. It holds page metadata only: page text stays in CodeFactory's data folder.
 */

/** Work key prefix of an import's sessions: `context-import:<importId>:<stage>[:<topicId>]`. */
export const CONTEXT_IMPORT_WORK_KEY_PREFIX = "context-import:";

/** Most pages one import may read. */
export const CONTEXT_IMPORT_MAX_PAGES = 50;
/** Most topics a plan may hold. */
export const CONTEXT_IMPORT_MAX_TOPICS = 20;
/** Most pages one topic is written from. */
export const CONTEXT_IMPORT_TOPIC_MAX_PAGES = 6;
/** Characters kept of one page's text; the rest is cut and the page marked `truncated`. */
export const CONTEXT_IMPORT_PAGE_MAX_CHARS = 40_000;
/** Most agent sessions one import runs at once. */
export const CONTEXT_IMPORT_MAX_AGENTS = 4;
/** Times a stage's session may end without its result before the work counts as failed. */
export const CONTEXT_IMPORT_MAX_ATTEMPTS = 3;

/** What an import may spend, from the usage ledger: dollars, tokens or both. */
export const ContextImportBudget = z
  .object({
    usd: z.number().positive().max(500).optional(),
    tokens: z.int().positive().optional(),
  })
  .refine(
    (b) => b.usd !== undefined || b.tokens !== undefined,
    "Set a budget in dollars or tokens",
  );
export type ContextImportBudget = z.infer<typeof ContextImportBudget>;

/** `POST /api/projects/:id/context/import`: start an import of a website. */
export const ContextImportRequest = z.object({
  /** The page to start from; child pages are followed from it. */
  url: z
    .string()
    .trim()
    .max(2_000)
    .refine((u) => {
      try {
        return ["http:", "https:"].includes(new URL(u).protocol);
      } catch {
        return false;
      }
    }, "Enter an http or https address"),
  /** Most pages to read. */
  maxPages: z.int().min(1).max(CONTEXT_IMPORT_MAX_PAGES).default(15),
  /** How many links deep to follow from the start page (0: that page only). */
  maxDepth: z.int().min(0).max(3).default(1),
  /** The library folder the drafts go under, e.g. `regulatory`; the planner chooses when omitted. */
  dir: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63})?$/)
    .optional(),
  /** What to look for or leave out, in the person's words. */
  notes: z.string().trim().max(2_000).optional(),
  /** Agent sessions at once. */
  maxAgents: z.int().min(1).max(CONTEXT_IMPORT_MAX_AGENTS).default(2),
  /** What the import may spend before it stops and waits for a person. */
  budget: ContextImportBudget.default({ usd: 3 }),
});
export type ContextImportRequest = z.infer<typeof ContextImportRequest>;
export type ContextImportRequestInit = z.input<typeof ContextImportRequest>;

/** The import that started, or the one of the same site that is still under way. */
export const ContextImportResponse = z.object({
  status: z.enum(["started", "already_running"]),
  importId: Id,
});
export type ContextImportResponse = z.infer<typeof ContextImportResponse>;

/** The stage sessions of an import; each sees only its stage's tools. */
export const ContextImportRole = z.enum(["collector", "planner", "writer", "checker"]);
export type ContextImportRole = z.infer<typeof ContextImportRole>;

/**
 * Where an import is:
 * - `collecting`, `planning`: its first two stages, one session each;
 * - `working`: topics are being written and checked;
 * - `finished`: every topic reached review or failed;
 * - `stopped`: a person stopped it or its budget was reached (`reason`); it can be resumed;
 * - `failed`: collecting or planning did not complete (`reason`); it can be resumed.
 */
export const ContextImportState = z.enum([
  "collecting",
  "planning",
  "working",
  "finished",
  "stopped",
  "failed",
]);
export type ContextImportState = z.infer<typeof ContextImportState>;

/** The states in which the loop starts work. */
export const ContextImportActiveState = z.enum(["collecting", "planning", "working"]);
export type ContextImportActiveState = z.infer<typeof ContextImportActiveState>;

/** Whether the loop still works on an import in this state. */
export function isActiveImportState(state: ContextImportState): state is ContextImportActiveState {
  return ContextImportActiveState.safeParse(state).success;
}

/** One page the collector saved. Its text is a file in the data folder, never in an event. */
export const ContextImportPage = z.object({
  /** `p1`, `p2`, ... in the order they were saved. */
  id: z.string().regex(/^p\d{1,3}$/),
  url: z.string().max(2_000),
  title: z.string().max(300),
  /** Characters of text stored (after masking and the size cap). */
  chars: z.int().nonnegative(),
  /** SHA-256 of the stored text, so a later reader can tell it is unchanged. */
  hash: z.string(),
  /** Secret-looking values masked before storing. */
  masked: z.int().nonnegative(),
  /** The page was longer than `CONTEXT_IMPORT_PAGE_MAX_CHARS`. */
  truncated: z.boolean(),
  savedAt: Timestamp,
});
export type ContextImportPage = z.infer<typeof ContextImportPage>;

/** A stage session at work: which one, and how it stood when it was handed the work. */
export const ContextImportRun = z.object({
  sessionId: Id,
  /** Turns the session had had then: it has finished once it ran another and went quiet. */
  turns: z.int().nonnegative(),
  since: Timestamp,
});
export type ContextImportRun = z.infer<typeof ContextImportRun>;

/**
 * Where a topic is: `write` and `check` are worked by an agent (or wait for a free one, while
 * `run` is null); `review` means its draft was handed to the person; `failed` means it stopped
 * with `reason` and waits for a retry.
 */
export const ContextImportTopicStage = z.enum(["write", "check", "review", "failed"]);
export type ContextImportTopicStage = z.infer<typeof ContextImportTopicStage>;

export const ContextImportTopic = z.object({
  /** `t1`, `t2`, ... in plan order. */
  id: z.string().regex(/^t\d{1,3}$/),
  title: z.string().max(200),
  /** The library slug its draft gets; fixed by the plan, never by the writer. */
  slug: ContextSlug,
  /** `update`: a library document with this slug exists and the draft proposes a change to it. */
  action: z.enum(["new", "update"]),
  /** The pages it is written from, and checked against. */
  pageIds: z.array(z.string()).min(1).max(CONTEXT_IMPORT_TOPIC_MAX_PAGES),
  stage: ContextImportTopicStage,
  /** The session working on it now; null while it waits for a free agent or is not worked. */
  run: ContextImportRun.nullable(),
  writerSessionId: Id.nullable(),
  checkerSessionId: Id.nullable(),
  /** Revise rounds so far: 0, or 1 once a failed check went back to the writer. */
  round: z.int().min(0).max(1),
  /** Times the current stage's session ended without its result. */
  attempts: z.int().nonnegative(),
  /** The latest check of its draft; null before the first. */
  check: ContextDraftCheck.nullable(),
  /** Why it failed; null otherwise. */
  reason: z.string().nullable(),
  /** The stage it failed in; null unless `stage` is `failed`. */
  failedStage: z.enum(["write", "check"]).nullable(),
  /** What the person decided about its draft; null until they have. */
  decision: z.enum(["approved", "rejected"]).nullable(),
  /** Since when it has been in its current stage. */
  stageSince: Timestamp,
});
export type ContextImportTopic = z.infer<typeof ContextImportTopic>;

/** One import: its request, where it is, its pages (metadata) and its topics. */
export const ContextImport = z.object({
  id: Id,
  projectId: Id,
  /** The site's host, lowercase: one import per site at a time. */
  host: z.string(),
  request: ContextImportRequest,
  /**
   * The provider the import's sessions run on: chosen from the settings when it starts, and
   * again each time it is resumed.
   */
  provider: ProviderId,
  state: ContextImportState,
  /** Why it stopped or failed; null otherwise. */
  reason: z.string().nullable(),
  /** The state a stopped or failed import carries on from when it is resumed. */
  resumeTo: ContextImportActiveState.nullable(),
  /** The collector or planner at work (by `state`); null while none is. */
  run: ContextImportRun.nullable(),
  collectorSessionId: Id.nullable(),
  plannerSessionId: Id.nullable(),
  /** Times the collector and the planner ended without a result. */
  attempts: z.object({ collect: z.int().nonnegative(), plan: z.int().nonnegative() }),
  /** Every session the import started, for its cost and the agents-at-once limit. */
  sessionIds: z.array(Id),
  pages: z.array(ContextImportPage).max(CONTEXT_IMPORT_MAX_PAGES),
  /** Pages the plan left out of every topic, with why. */
  skipped: z.array(z.object({ pageId: z.string(), reason: z.string().max(300) })),
  topics: z.array(ContextImportTopic).max(CONTEXT_IMPORT_MAX_TOPICS),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  finishedAt: Timestamp.nullable(),
});
export type ContextImport = z.infer<typeof ContextImport>;

/** What the planner submits with `submit_import_plan`. */
export const ContextImportPlan = z.object({
  topics: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        slug: ContextSlug.describe(
          "area/topic/name in lowercase letters, digits and dashes. Use an existing document's slug with action 'update' to propose a change to it.",
        ),
        action: z.enum(["new", "update"]),
        pageIds: z
          .array(z.string())
          .min(1)
          .max(CONTEXT_IMPORT_TOPIC_MAX_PAGES)
          .describe("The pages this document is written from, e.g. ['p1', 'p4']"),
      }),
    )
    .max(CONTEXT_IMPORT_MAX_TOPICS),
  skipped: z
    .array(z.object({ pageId: z.string(), reason: z.string().trim().min(1).max(300) }))
    .default([])
    .describe("Pages that belong in no document, each with why"),
});
export type ContextImportPlan = z.infer<typeof ContextImportPlan>;

/** What the checker submits with `submit_import_check`. A failed check names what is wrong. */
export const ContextImportCheckSubmission = z
  .object({
    verdict: z.enum(["pass", "fail"]),
    findings: z.array(ContextCheckFinding).max(30).default([]),
    note: z
      .string()
      .trim()
      .max(600)
      .optional()
      .describe("One or two sentences on what you compared"),
  })
  .refine((c) => c.verdict === "pass" || c.findings.length > 0, "A failed check needs a finding");
export type ContextImportCheckSubmission = z.infer<typeof ContextImportCheckSubmission>;

/** Spend of some of an import's sessions, from the usage ledger. */
export const ContextImportSpend = z.object({
  usd: z.number().nonnegative(),
  tokens: z.int().nonnegative(),
  turns: z.int().nonnegative(),
  /** Turns with tokens but no reported cost and no price: `usd` leaves them out. */
  unpricedTurns: z.int().nonnegative(),
});
export type ContextImportSpend = z.infer<typeof ContextImportSpend>;

/** `GET /api/projects/:id/context/imports/:importId`: an import and what is read with it. */
export const ContextImportView = z.object({
  import: ContextImport,
  spend: z.object({
    total: ContextImportSpend,
    collect: ContextImportSpend,
    plan: ContextImportSpend,
    /** By topic id. */
    topics: z.record(z.string(), ContextImportSpend),
  }),
  /** Slugs of its topics whose draft still waits under To review. */
  pendingDrafts: z.array(ContextSlug),
});
export type ContextImportView = z.infer<typeof ContextImportView>;

/** One line of `GET /api/projects/:id/context/imports`. */
export const ContextImportSummary = z.object({
  id: Id,
  host: z.string(),
  url: z.string(),
  state: ContextImportState,
  reason: z.string().nullable(),
  pages: z.int().nonnegative(),
  topics: z.int().nonnegative(),
  /** Things of it only a person can move on, drafts to review included. */
  needsYou: z.int().nonnegative(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type ContextImportSummary = z.infer<typeof ContextImportSummary>;

export const ContextImportList = z.object({ imports: z.array(ContextImportSummary) });
export type ContextImportList = z.infer<typeof ContextImportList>;

/** `POST .../imports/:importId/resume`: carry on a stopped or failed import, with a new budget if given. */
export const ResumeContextImportRequest = z.object({ budget: ContextImportBudget.optional() });
export type ResumeContextImportRequest = z.infer<typeof ResumeContextImportRequest>;

/** `POST .../imports/:importId/retry`: put a failed topic back to work. */
export const RetryContextImportTopicRequest = z.object({ topicId: z.string() });
export type RetryContextImportTopicRequest = z.infer<typeof RetryContextImportTopicRequest>;

/** Payload of the import's persisted event (projected into `context_imports`). */
export const CONTEXT_IMPORT_EVENT_PAYLOADS = {
  "context.import.updated": z.object({ import: ContextImport }),
} as const;

/** What of an import waits on a person. */
export interface ContextImportNeeds {
  /** Drafts under To review. */
  toReview: number;
  /** Of those, the ones whose check failed twice. */
  checkFailed: number;
  /** Topics that stopped without a draft. */
  failedTopics: number;
  /** The import itself stopped or failed. */
  halted: boolean;
  total: number;
}

/** What of an import waits on a person; `pending` is the slugs still under To review. */
export function contextImportNeeds(
  imp: Pick<ContextImport, "state" | "topics">,
  pending: ReadonlySet<string>,
): ContextImportNeeds {
  const waiting = imp.topics.filter(
    (t) => t.stage === "review" && t.decision === null && pending.has(t.slug),
  );
  const failedTopics = imp.topics.filter((t) => t.stage === "failed").length;
  const halted = imp.state === "stopped" || imp.state === "failed";
  return {
    toReview: waiting.length,
    checkFailed: waiting.filter((t) => t.check?.verdict === "fail").length,
    failedTopics,
    halted,
    total: waiting.length + failedTopics + (halted ? 1 : 0),
  };
}

/**
 * What a writer submits with `submit_context_draft`: the document only. Its slug comes from the
 * plan and its source link from the topic's pages, so a writer can't put a draft anywhere else.
 */
export const ContextImportDraftInput = ContextDraftSubmission.omit({ slug: true, sourceUrl: true });
export type ContextImportDraftInput = z.infer<typeof ContextImportDraftInput>;
