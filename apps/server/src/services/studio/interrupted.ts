import type { StudioDoc, StudioEpic, StudioVisionTurn } from "@codefactory/contracts";
import { settleAreas } from "./areas";
import { settleDuplicates } from "./change-dedupe";
import { settleCodebase } from "./codebase";
import { settleCurrentApp } from "./current-app";
import { settleEvidence } from "./evidence";
import { settleAsks } from "./explain";
import { settleFacts, settleUnreviewed } from "./facts";
import { settleReworks } from "./review-rework";
import { settleSignals } from "./signals";
import type { StudioService } from "./studio-service";
import { talkJob } from "./vision-talk";

/**
 * A draft or scan left running by a server that stopped reads as failed, so it can be started
 * again (the record is corrected on its next save).
 */
export function settleInterrupted(studio: StudioService, doc: StudioDoc): StudioDoc {
  const at = studio.now().toISOString();
  const why = "CodeFactory stopped before this finished. Start it again.";
  let next = doc;
  const draft = doc.vision.draft;
  if (draft?.status === "drafting" && !studio.isRunning(doc.projectId, "vision")) {
    next = {
      ...next,
      vision: { ...next.vision, draft: { ...draft, status: "failed", error: why } },
    };
  }
  next = settleVision(next, (job) => studio.isRunning(doc.projectId, job), why);
  const stuck = (targetId: string) => !studio.isRunning(doc.projectId, `brainstorm:${targetId}`);
  if (
    doc.brainstorms.some((b) => b.rounds.some((r) => r.status === "thinking") && stuck(b.target.id))
  ) {
    next = {
      ...next,
      brainstorms: next.brainstorms.map((b) =>
        stuck(b.target.id)
          ? {
              ...b,
              rounds: b.rounds.map((r) =>
                r.status === "thinking" ? { ...r, status: "failed", error: why } : r,
              ),
            }
          : b,
      ),
    };
  }
  const reviewing = (e: StudioEpic) =>
    e.review?.status === "reviewing" && !studio.isRunning(doc.projectId, `review:${e.id}`);
  if (next.domains.some((d) => d.capabilities.some((c) => c.epics.some(reviewing)))) {
    next = {
      ...next,
      domains: next.domains.map((d) => ({
        ...d,
        capabilities: d.capabilities.map((c) => ({
          ...c,
          epics: c.epics.map((e) =>
            reviewing(e) && e.review
              ? { ...e, review: { ...e.review, status: "failed", error: why } }
              : e,
          ),
        })),
      })),
    };
  }
  const legacyStuck = (m: string) =>
    !studio.isRunning(doc.projectId, `legacy:${m}`) &&
    !studio.isRunning(doc.projectId, "legacy:all") &&
    !reading(studio, doc.projectId);
  if (next.legacyScans.some((s) => s.status === "scanning" && legacyStuck(s.module))) {
    next = {
      ...next,
      legacyScans: next.legacyScans.map((s) =>
        s.status === "scanning" && legacyStuck(s.module)
          ? { ...s, status: "failed", progress: null, error: why }
          : s,
      ),
    };
  }
  if (
    next.parity.some((p) => p.status === "checking") &&
    !studio.isRunning(doc.projectId, "parity") &&
    !reading(studio, doc.projectId)
  ) {
    next = {
      ...next,
      parity: next.parity.map((p) =>
        p.status === "checking" ? { ...p, status: "failed", error: why, finishedAt: at } : p,
      ),
    };
  }
  const stuckRun = (s: StudioDoc["scans"][number]) =>
    s.status === "running" && !studio.isRunning(doc.projectId, `scan:${s.id}`);
  if (doc.scans.some(stuckRun)) {
    next = {
      ...next,
      scans: next.scans.map((s) =>
        stuckRun(s)
          ? {
              ...s,
              status: "failed",
              error: `${why}${s.checkpoint ? " Resume carries on from the last step it finished." : ""}`,
              step: null,
              finishedAt: at,
            }
          : s,
      ),
    };
  }
  const running = (job: string) =>
    job === "scan"
      ? studio.anyRunning(doc.projectId, "scan:")
      : studio.isRunning(doc.projectId, job);
  next = settleAreas(next, running, why);
  next = settleCurrentApp(next, running("current-app") || reading(studio, doc.projectId), why);
  return settleDuplicates(
    settleFacts(
      settleUnreviewed(
        settleReworks(
          settleAsks(
            settleCodebase(
              settleEvidence(settleSignals(next, running, why), running, why),
              running("codebase") || reading(studio, doc.projectId),
              why,
            ),
            running,
          ),
          running,
        ),
      ),
    ),
  );
}

/** A brainstorm turn or goal check that nothing is working on any more reads as failed. */
function settleVision(doc: StudioDoc, running: (job: string) => boolean, why: string): StudioDoc {
  const { talk, check } = doc.vision;
  let vision = doc.vision;
  const stopped = (t: StudioVisionTurn) => t.status === "thinking" && !running(talkJob(t.id));
  if (talk?.turns.some(stopped)) {
    const turns = talk.turns.map((t) =>
      stopped(t) ? { ...t, status: "failed" as const, error: why } : t,
    );
    vision = { ...vision, talk: { ...talk, turns } };
  }
  if (check?.status === "checking" && !running("vision-check")) {
    vision = { ...vision, check: { ...check, status: "failed", error: why } };
  }
  return vision === doc.vision ? doc : { ...doc, vision };
}

/** Whether an area or a gap analysis is reading code and comparing it as part of its own job. */
function reading(studio: StudioService, projectId: string): boolean {
  return studio.anyRunning(projectId, "area:") || studio.anyRunning(projectId, "scan:");
}
