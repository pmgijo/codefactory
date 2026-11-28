import {
  type ContextImport,
  type ContextImportBudget,
  type ContextImportRun,
  isActiveImportState,
} from "@codefactory/contracts";
import { at, mapTopic, type SlotRef, settle } from "./steps";

/**
 * What a person does to a site import (§12.7), and what the loop reads from it: resuming,
 * retrying a topic, recording a decision on a draft, and which slots wait for or hold an agent.
 * Pure, like `steps.ts`.
 */

/** Carry on a stopped or failed import from the stage it was at, with a new budget if given. */
export function resume(
  imp: ContextImport,
  budget: ContextImportBudget | undefined,
  now: Date,
): ContextImport {
  if (imp.state !== "stopped" && imp.state !== "failed") return imp;
  const next: ContextImport = {
    ...imp,
    state: imp.resumeTo ?? "working",
    reason: null,
    resumeTo: null,
    attempts: { collect: 0, plan: 0 },
    request: budget ? { ...imp.request, budget } : imp.request,
  };
  return settle(at(next, now), now);
}

/**
 * Put a failed topic back to work: to its check when its draft is still held (`hasDraft`), else
 * to its writer. A finished import is working again.
 */
export function retryTopic(
  imp: ContextImport,
  topicId: string,
  hasDraft: boolean,
  now: Date,
): ContextImport {
  const topic = imp.topics.find((t) => t.id === topicId);
  if (topic?.stage !== "failed") return imp;
  const next = mapTopic(imp, topicId, (t) => ({
    ...t,
    stage: hasDraft ? "check" : "write",
    run: null,
    attempts: 0,
    reason: null,
    failedStage: null,
    stageSince: now.toISOString(),
  }));
  const reopened =
    imp.state === "finished" ? { ...next, state: "working" as const, finishedAt: null } : next;
  return at(reopened, now);
}

/** A person approved or rejected the draft of the topic with this slug. */
export function draftDecided(
  imp: ContextImport,
  slug: string,
  decision: "approved" | "rejected",
  now: Date,
): ContextImport {
  const topic = imp.topics.find(
    (t) => t.slug === slug && t.stage === "review" && t.decision === null,
  );
  if (!topic) return imp;
  return at(
    mapTopic(imp, topic.id, (t) => ({ ...t, decision })),
    now,
  );
}

const topicSlot = (stage: "write" | "check", topicId: string): SlotRef => ({ stage, topicId });

/** Every slot waiting for an agent, in the order they are served: checks before new writing. */
export function openSlots(imp: ContextImport): SlotRef[] {
  if (imp.state === "collecting") return imp.run ? [] : [{ stage: "collect" }];
  if (imp.state === "planning") return imp.run ? [] : [{ stage: "plan" }];
  if (imp.state !== "working") return [];
  const waiting = imp.topics.filter((t) => t.run === null);
  return [
    ...waiting.filter((t) => t.stage === "check").map((t) => topicSlot("check", t.id)),
    ...waiting.filter((t) => t.stage === "write").map((t) => topicSlot("write", t.id)),
  ];
}

/** Every slot a session is working, with its run. */
export function runningSlots(imp: ContextImport): Array<{ ref: SlotRef; run: ContextImportRun }> {
  if (!isActiveImportState(imp.state)) return [];
  const out: Array<{ ref: SlotRef; run: ContextImportRun }> = [];
  if (imp.run && imp.state === "collecting") out.push({ ref: { stage: "collect" }, run: imp.run });
  if (imp.run && imp.state === "planning") out.push({ ref: { stage: "plan" }, run: imp.run });
  for (const t of imp.topics) {
    if (t.run && (t.stage === "write" || t.stage === "check")) {
      out.push({ ref: topicSlot(t.stage, t.id), run: t.run });
    }
  }
  return out;
}

/** A stable name for a slot, for work keys and logs: `collect`, `write:t3`. */
export function slotKey(ref: SlotRef): string {
  return "topicId" in ref ? `${ref.stage}:${ref.topicId}` : ref.stage;
}
