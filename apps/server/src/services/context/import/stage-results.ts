import {
  CONTEXT_FILE_MAX_BYTES,
  type ContextDraftCheck,
  type ContextDraftSubmission,
  type ContextImportCheckSubmission,
  type ContextImportDraftInput,
  type ContextImportPlan,
  redactAndCount,
} from "@codefactory/contracts";
import { badRequest, conflict, errorMessage } from "../../errors";
import { type ImportContext, mutate } from "./context";
import { needRole, topicOf } from "./stage-tools";
import {
  applyPlan,
  checkOutcome,
  draftSubmitted,
  failTopic,
  planProblems,
  toReview,
  toRevise,
} from "./steps";

/**
 * What a site import's stage sessions hand in (§12.7): the plan, a draft, a check. Each is
 * accepted only from the session that holds that work, only while the import waits for it, and
 * moves the import on in the same step. A draft reaches the drafts folder, where a person
 * reviews it, only once its check has run.
 */

const clean = (text: string) => redactAndCount(text).text;

/** The planner's plan: refused with what is wrong, else applied (the topics wait for writers). */
export function submitPlan(ctx: ImportContext, sessionId: string, plan: ContextImportPlan): string {
  const { import: imp } = needRole(ctx, sessionId, "planner");
  const problems = planProblems(imp, plan, new Set(ctx.librarySlugs(imp.projectId)));
  if (problems.length > 0) {
    throw badRequest(
      ["The plan can't be used, nothing was saved:", ...problems.map((p) => `- ${p}`)].join("\n"),
      "context_import_plan_invalid",
    );
  }
  const safe: ContextImportPlan = {
    topics: plan.topics.map((t) => ({ ...t, title: clean(t.title) })),
    skipped: plan.skipped.map((s) => ({ ...s, reason: clean(s.reason) })),
  };
  const next = mutate(ctx, imp.id, (current) => applyPlan(current, safe, ctx.now()));
  const n = next?.topics.length ?? 0;
  return `Plan accepted: ${n} ${n === 1 ? "document" : "documents"} will be written. End your turn now.`;
}

/**
 * A writer's draft, held in the data folder until its check has run. The slug is the plan's and
 * the source link the topic's first page, whatever the writer sent; secret-looking values are
 * masked before anything is stored.
 */
export function submitDraft(
  ctx: ImportContext,
  sessionId: string,
  input: ContextImportDraftInput,
): string {
  const held = needRole(ctx, sessionId, "writer");
  const topic = topicOf(held);
  const imp = held.import;
  const source = imp.pages.find((p) => p.id === topic.pageIds[0])?.url ?? imp.request.url;
  const draft: ContextDraftSubmission = {
    slug: topic.slug,
    title: clean(input.title),
    summary: clean(input.summary),
    keywords: input.keywords.map(clean),
    sourceUrl: source,
    ...(input.reviewEveryDays ? { reviewEveryDays: input.reviewEveryDays } : {}),
    body: clean(input.body),
  };
  if (Buffer.byteLength(draft.body, "utf8") > CONTEXT_FILE_MAX_BYTES - 4_000) {
    throw badRequest(
      `A context document is limited to ${CONTEXT_FILE_MAX_BYTES / 1000} KB: shorten it`,
      "context_too_large",
    );
  }
  ctx.files.writeDraft(imp.id, topic.id, draft);
  mutate(ctx, imp.id, (current) => draftSubmitted(current, topic.id, ctx.now()));
  return "Draft received. A checker now compares it with the source pages. End your turn now.";
}

/**
 * A checker's verdict. A pass, or a second failure, hands the held draft to the person with the
 * check attached; a first failure sends the findings back to the writer for one revise round.
 */
export function submitCheck(
  ctx: ImportContext,
  sessionId: string,
  input: ContextImportCheckSubmission,
): string {
  const held = needRole(ctx, sessionId, "checker");
  const topic = topicOf(held);
  const imp = held.import;
  const check: ContextDraftCheck = {
    verdict: input.verdict,
    findings: input.findings.map((f) => ({
      kind: f.kind,
      detail: clean(f.detail),
      ...(f.quote ? { quote: clean(f.quote) } : {}),
    })),
    note: input.note ? clean(input.note) : null,
    importId: imp.id,
    topicId: topic.id,
    round: topic.round,
    checkedAt: ctx.now().toISOString(),
  };
  if (checkOutcome(topic, check.verdict) === "revise") {
    mutate(ctx, imp.id, (current) => toRevise(current, topic.id, check, ctx.now()));
    return "Check recorded: the draft goes back to its writer once with your findings. End your turn now.";
  }
  const draft = ctx.files.readDraft(imp.id, topic.id);
  if (!draft) throw conflict("The draft is gone: nothing to hand on", "context_no_draft");
  try {
    // Its check is read from the import (`draftChecks`), recorded just below.
    ctx.drafts.submit(imp.projectId, draft);
  } catch (error) {
    // The drafts folder refused it (full, or the file can't be written): the person decides.
    const reason = `Its draft could not be saved for review: ${errorMessage(error)}`;
    mutate(ctx, imp.id, (current) => failTopic(current, topic.id, reason, ctx.now()));
    return `Check recorded, but the draft could not be saved for review (${errorMessage(error)}). End your turn now.`;
  }
  ctx.files.removeDraft(imp.id, topic.id);
  mutate(ctx, imp.id, (current) => toReview(current, topic.id, check, ctx.now()));
  return check.verdict === "pass"
    ? "Check recorded: the draft waits for a person's review. End your turn now."
    : "Check recorded: the draft goes to a person with your findings. End your turn now.";
}
