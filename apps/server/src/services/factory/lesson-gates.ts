import {
  type FactoryLesson,
  type LessonCheck,
  type LessonCheckProposal,
  type LessonGateRequest,
  type LessonGateResponse,
  lessonCheckName,
  lessonKey,
  type ProjectCheck,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import { applyChecks } from "../ground-truth/apply";
import type { FactoryContext } from "./context";

/**
 * "Lessons into gates" (`FactoryTuning.lessonGates`, off by default): a lesson only helps when
 * the next agent reads its brief and follows it, so a rule that a command can check is better as
 * one of the project's checks. Reviewers may propose a command with a lesson; a person makes it a
 * gate, which writes the check into `.codefactory/project.json` (the same path as the ground-truth
 * page's Apply), never more. Nothing runs, installs or commits on its own; the person commits the
 * file, and removing the check from it undoes the gate.
 */

/** Whether the project's factory turns lessons into gates. */
export function lessonGatesOn(ctx: FactoryContext, projectId: string): boolean {
  const tuning = ctx.store.loopOrNew(projectId, ctx.now()).tuning;
  return tuning.learnFromReviews && tuning.lessonGates;
}

/**
 * The checks a verdict proposed, by the key of the lesson each belongs to; empty while "Lessons
 * into gates" is off, so nothing is kept for it.
 */
export function proposedChecks(
  ctx: FactoryContext,
  projectId: string,
  proposals: readonly LessonCheckProposal[] | undefined,
): Map<string, LessonCheck> {
  const checks = new Map<string, LessonCheck>();
  if (!proposals?.length || !lessonGatesOn(ctx, projectId)) return checks;
  for (const { lesson, ...check } of proposals) checks.set(lessonKey(lesson), check);
  return checks;
}

/** A lesson with the check proposed for it, unless a person already made it a gate. */
export function withProposedCheck(lesson: FactoryLesson, check: LessonCheck | undefined) {
  return check && !lesson.gate ? { ...lesson, check } : lesson;
}

/**
 * Make a lesson one of the project's checks, at a person's request. A command that already is a
 * check still marks the lesson as gated; one over the project's limit doesn't.
 */
export function gateLesson(
  ctx: FactoryContext,
  projectPath: string,
  projectId: string,
  lessonId: string,
  req: LessonGateRequest,
): LessonGateResponse {
  if (!lessonGatesOn(ctx, projectId)) {
    throw conflict(
      'Lessons into gates is off: turn on "Learn from reviews" and "Lessons into gates" in the factory\'s limits first',
      "lesson_gates_off",
    );
  }
  const lesson = ctx.store.lesson(projectId, lessonId);
  if (!lesson) throw notFound("No such lesson", "lesson_not_found");
  if (lesson.removedAt) throw conflict("That lesson was forgotten", "lesson_forgotten");
  const name = req.name ?? lessonCheckName(lesson);
  const stage = req.stage ?? "pr";
  const check: ProjectCheck = { command: req.command, name, kind: "other", stage };
  const result = applyChecks(projectPath, [check]);
  const written =
    result.added.length > 0 || result.skipped.some((s) => s.reason.startsWith("Already"));
  if (!written) return { ...result, lesson };
  const gated = ctx.store.saveLesson({
    ...lesson,
    gate: { command: req.command, name, stage, at: ctx.now().toISOString() },
  });
  return { ...result, lesson: gated };
}
