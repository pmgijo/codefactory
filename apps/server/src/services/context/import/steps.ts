import {
  CONTEXT_IMPORT_MAX_ATTEMPTS,
  type ContextDraftCheck,
  type ContextImport,
  type ContextImportPage,
  type ContextImportPlan,
  type ContextImportRequest,
  type ContextImportTopic,
  isActiveImportState,
} from "@codefactory/contracts";

/**
 * The transitions of a site import (§12.7), as pure functions over its record: each takes the
 * import as stored and returns it as it should be stored next. The loop (`loop.ts`) and the
 * stage tools (`import-service.ts`) decide when; nothing here starts a session or reads a clock.
 */

/** One piece of work an agent session does: a stage of the import, or of one topic. */
export type SlotRef =
  | { stage: "collect" }
  | { stage: "plan" }
  | { stage: "write"; topicId: string }
  | { stage: "check"; topicId: string };

/** How a stage session stopped without its result. */
export interface RunEnd {
  /** The session can't take another message (failed, stopped or gone): a new one is started. */
  dead: boolean;
  /** Why, when the session said (its error). */
  why: string | null;
}

/** The import stamped as changed now. */
export const at = (imp: ContextImport, now: Date): ContextImport => ({
  ...imp,
  updatedAt: now.toISOString(),
});

/** The import with one topic changed. */
export function mapTopic(
  imp: ContextImport,
  topicId: string,
  change: (t: ContextImportTopic) => ContextImportTopic,
): ContextImport {
  return { ...imp, topics: imp.topics.map((t) => (t.id === topicId ? change(t) : t)) };
}

/** The site's host, lowercase: what makes two imports the same site. */
export function importHost(url: string): string {
  return new URL(url).host.toLowerCase();
}

export function newImport(input: {
  id: string;
  projectId: string;
  request: ContextImportRequest;
  provider: string;
  now: Date;
}): ContextImport {
  const now = input.now.toISOString();
  return {
    id: input.id,
    projectId: input.projectId,
    host: importHost(input.request.url),
    request: input.request,
    provider: input.provider,
    state: "collecting",
    reason: null,
    resumeTo: null,
    run: null,
    collectorSessionId: null,
    plannerSessionId: null,
    attempts: { collect: 0, plan: 0 },
    sessionIds: [],
    pages: [],
    skipped: [],
    topics: [],
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
  };
}

/** Whether the slot is still waiting for an agent: the import is at that stage and nobody has it. */
export function slotOpen(imp: ContextImport, ref: SlotRef): boolean {
  if (ref.stage === "collect") return imp.state === "collecting" && imp.run === null;
  if (ref.stage === "plan") return imp.state === "planning" && imp.run === null;
  const topic = imp.topics.find((t) => t.id === ref.topicId);
  return imp.state === "working" && topic?.stage === ref.stage && topic.run === null;
}

/** The session that last worked the slot, if one did. */
export function slotSession(imp: ContextImport, ref: SlotRef): string | null {
  if (ref.stage === "collect") return imp.collectorSessionId;
  if (ref.stage === "plan") return imp.plannerSessionId;
  const topic = imp.topics.find((t) => t.id === ref.topicId);
  if (!topic) return null;
  return ref.stage === "write" ? topic.writerSessionId : topic.checkerSessionId;
}

/** Times the slot's session ended without its result. */
export function slotAttempts(imp: ContextImport, ref: SlotRef): number {
  if (ref.stage === "collect") return imp.attempts.collect;
  if (ref.stage === "plan") return imp.attempts.plan;
  return imp.topics.find((t) => t.id === ref.topicId)?.attempts ?? 0;
}

/**
 * A session took the slot's work. Unchanged when the slot is no longer open (the work moved on
 * while the session was being started).
 */
export function attachRun(
  imp: ContextImport,
  ref: SlotRef,
  sessionId: string,
  turns: number,
  now: Date,
): ContextImport {
  if (!slotOpen(imp, ref)) return imp;
  const run = { sessionId, turns, since: now.toISOString() };
  const sessionIds = imp.sessionIds.includes(sessionId)
    ? imp.sessionIds
    : [...imp.sessionIds, sessionId];
  const base = at({ ...imp, sessionIds }, now);
  if (ref.stage === "collect") return { ...base, run, collectorSessionId: sessionId };
  if (ref.stage === "plan") return { ...base, run, plannerSessionId: sessionId };
  return mapTopic(base, ref.topicId, (t) =>
    ref.stage === "write"
      ? { ...t, run, writerSessionId: sessionId }
      : { ...t, run, checkerSessionId: sessionId },
  );
}

/** The collector saved a page. */
export function pageSaved(imp: ContextImport, page: ContextImportPage, now: Date): ContextImport {
  return at({ ...imp, pages: [...imp.pages, page] }, now);
}

/** Collecting is over: the planner is next. */
export function collectDone(imp: ContextImport, now: Date): ContextImport {
  if (imp.state !== "collecting") return imp;
  return at({ ...imp, state: "planning", run: null }, now);
}

/**
 * What is wrong with a plan, in words the planner can act on; empty when it can be applied.
 * `existing` is the slugs of the library's documents.
 */
export function planProblems(
  imp: Pick<ContextImport, "pages" | "request">,
  plan: ContextImportPlan,
  existing: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const known = new Set(imp.pages.map((p) => p.id));
  const used = new Set<string>();
  const slugs = new Set<string>();
  const dir = imp.request.dir;
  for (const topic of plan.topics) {
    const unknown = topic.pageIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      problems.push(`${topic.slug}: no such page ${unknown.join(", ")}`);
    }
    for (const id of topic.pageIds) used.add(id);
    if (slugs.has(topic.slug)) problems.push(`${topic.slug}: used by two topics; merge them`);
    slugs.add(topic.slug);
    if (dir && !topic.slug.startsWith(`${dir}/`)) {
      problems.push(`${topic.slug}: every document goes under ${dir}/`);
    }
    if (topic.action === "update" && !existing.has(topic.slug)) {
      problems.push(`${topic.slug}: the library has no such document; use action "new"`);
    }
    if (topic.action === "new" && existing.has(topic.slug)) {
      problems.push(
        `${topic.slug}: the library already has it; use action "update" or another slug`,
      );
    }
  }
  const skipped = new Set(plan.skipped.map((s) => s.pageId));
  const unknownSkips = [...skipped].filter((id) => !known.has(id));
  if (unknownSkips.length > 0) problems.push(`skipped: no such page ${unknownSkips.join(", ")}`);
  const left = imp.pages.filter((p) => !used.has(p.id) && !skipped.has(p.id)).map((p) => p.id);
  if (left.length > 0) {
    problems.push(`In no topic and not skipped: ${left.join(", ")}. Assign each or skip it.`);
  }
  return problems;
}

/** The plan is accepted: its topics wait for writers. With no topic the import is finished. */
export function applyPlan(imp: ContextImport, plan: ContextImportPlan, now: Date): ContextImport {
  if (imp.state !== "planning") return imp;
  const stamp = now.toISOString();
  const used = new Set(plan.topics.flatMap((t) => t.pageIds));
  const topics: ContextImportTopic[] = plan.topics.map((t, i) => ({
    id: `t${i + 1}`,
    title: t.title,
    slug: t.slug,
    action: t.action,
    pageIds: [...new Set(t.pageIds)],
    stage: "write",
    run: null,
    writerSessionId: null,
    checkerSessionId: null,
    round: 0,
    attempts: 0,
    check: null,
    reason: null,
    failedStage: null,
    decision: null,
    stageSince: stamp,
  }));
  const next: ContextImport = {
    ...imp,
    state: "working",
    run: null,
    topics,
    skipped: plan.skipped.filter((s) => !used.has(s.pageId)),
  };
  return settle(at(next, now), now);
}

/** The writer handed in the topic's draft: it waits for a checker. */
export function draftSubmitted(imp: ContextImport, topicId: string, now: Date): ContextImport {
  return at(
    mapTopic(imp, topicId, (t) =>
      t.stage === "write"
        ? { ...t, stage: "check", run: null, attempts: 0, stageSince: now.toISOString() }
        : t,
    ),
    now,
  );
}

/**
 * What a check's verdict does to its topic: a pass goes to review; a first failure goes back
 * to the writer; a second goes to review too, for the person, with the reasons.
 */
export function checkOutcome(
  topic: Pick<ContextImportTopic, "round">,
  verdict: ContextDraftCheck["verdict"],
): "review" | "revise" {
  return verdict === "fail" && topic.round === 0 ? "revise" : "review";
}

/** A failed first check: the topic goes back to its writer for one revise round. */
export function toRevise(
  imp: ContextImport,
  topicId: string,
  check: ContextDraftCheck,
  now: Date,
): ContextImport {
  return at(
    mapTopic(imp, topicId, (t) => ({
      ...t,
      stage: "write",
      round: 1,
      run: null,
      attempts: 0,
      check,
      stageSince: now.toISOString(),
    })),
    now,
  );
}

/** The topic's draft was handed to the person, with its check. */
export function toReview(
  imp: ContextImport,
  topicId: string,
  check: ContextDraftCheck,
  now: Date,
): ContextImport {
  const next = mapTopic(imp, topicId, (t) => ({
    ...t,
    stage: "review",
    run: null,
    check,
    reason: null,
    stageSince: now.toISOString(),
  }));
  return settle(at(next, now), now);
}

/** The topic stopped without a draft to review. */
export function failTopic(
  imp: ContextImport,
  topicId: string,
  reason: string,
  now: Date,
): ContextImport {
  const next = mapTopic(imp, topicId, (t) => ({
    ...t,
    stage: "failed",
    run: null,
    reason,
    failedStage: t.stage === "write" || t.stage === "check" ? t.stage : t.failedStage,
    stageSince: now.toISOString(),
  }));
  return settle(at(next, now), now);
}

/** Once every topic reached review or failed, the import is finished. */
export function settle(imp: ContextImport, now: Date): ContextImport {
  if (imp.state !== "working") return imp;
  if (imp.topics.some((t) => t.stage === "write" || t.stage === "check")) return imp;
  return {
    ...imp,
    state: "finished",
    run: null,
    reason: imp.topics.length === 0 ? "The plan found no topic worth a document" : imp.reason,
    finishedAt: now.toISOString(),
  };
}

const AGENT: Record<SlotRef["stage"], string> = {
  collect: "collector",
  plan: "planner",
  write: "writer",
  check: "checker",
};

const RESULT: Record<SlotRef["stage"], string> = {
  collect: "saving a page",
  plan: "submitting a plan",
  write: "submitting a draft",
  check: "submitting its check",
};

/**
 * The slot's session stopped without the stage's result. The collector is the exception: its
 * pages are its result, so with at least one saved, collecting is over. Otherwise the slot opens
 * again (for a nudge, or a new session when this one is dead) until it has ended
 * `CONTEXT_IMPORT_MAX_ATTEMPTS` times; then the topic fails, or the import for its first stages.
 */
export function runEnded(imp: ContextImport, ref: SlotRef, end: RunEnd, now: Date): ContextImport {
  if (ref.stage === "collect" && imp.pages.length > 0) return collectDone(imp, now);
  const attempts = slotAttempts(imp, ref) + 1;
  if (attempts >= CONTEXT_IMPORT_MAX_ATTEMPTS) {
    const why = end.why ? `: ${end.why}` : "";
    const reason =
      `The ${AGENT[ref.stage]} stopped ${attempts} times without ${RESULT[ref.stage]}${why}`.slice(
        0,
        600,
      );
    return "topicId" in ref
      ? failTopic(imp, ref.topicId, reason, now)
      : halt(imp, "failed", reason, now);
  }
  const base = at(imp, now);
  if (ref.stage === "collect") {
    return {
      ...base,
      run: null,
      attempts: { ...imp.attempts, collect: attempts },
      collectorSessionId: end.dead ? null : imp.collectorSessionId,
    };
  }
  if (ref.stage === "plan") {
    return {
      ...base,
      run: null,
      attempts: { ...imp.attempts, plan: attempts },
      plannerSessionId: end.dead ? null : imp.plannerSessionId,
    };
  }
  return mapTopic(base, ref.topicId, (t) => ({
    ...t,
    run: null,
    attempts,
    writerSessionId: ref.stage === "write" && end.dead ? null : t.writerSessionId,
    checkerSessionId: ref.stage === "check" && end.dead ? null : t.checkerSessionId,
  }));
}

/**
 * Stop the import where it is (`stopped`: a person or the budget; `failed`: a first stage that
 * didn't complete). Nothing runs until it is resumed, which carries on from the same stage.
 */
export function halt(
  imp: ContextImport,
  state: "stopped" | "failed",
  reason: string,
  now: Date,
): ContextImport {
  if (!isActiveImportState(imp.state)) return imp;
  return at(
    {
      ...imp,
      state,
      reason,
      resumeTo: imp.state,
      run: null,
      topics: imp.topics.map((t) => (t.run ? { ...t, run: null } : t)),
    },
    now,
  );
}
