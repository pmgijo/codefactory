import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReviewVerdictInit } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { LESSON_CHECKS_ASK } from "../src/services/factory/prompts";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { APPROVE, factorySteps } from "./support/factory-steps";

/**
 * "Lessons into gates" (`FactoryTuning.lessonGates`, off by default): reviewers may propose a
 * command that checks a lesson, and a person can write it into `.codefactory/project.json`.
 */

let env: FactoryEnv;
afterEach(() => env?.close());
const { verifying, review, enable } = factorySteps(() => env);

const CHANGELOG = "Every user-facing change adds a changelog fragment in changes/.";
const CHECK = "node scripts/release/changes.mjs --check";

const withCheck = (lesson: string, command: string): ReviewVerdictInit => ({
  ...APPROVE,
  lessons: [lesson],
  lessonChecks: [{ lesson, command }],
});

const lessons = () => env.factory.data.lessons(env.project.id, 20);
const reviewBrief = (prNumber: number) =>
  env.starts.filter((s) => s.workKey === `factory:review:${prNumber}`).at(-1)?.input?.text ?? "";
const configFile = () => join(env.project.path ?? "", ".codefactory", "project.json");
const config = () => JSON.parse(readFileSync(configFile(), "utf8"));

function setGates(on: boolean) {
  const loop = env.factory.data.loopOrNew(env.project.id);
  env.factory.data.saveLoop({ ...loop, tuning: { ...loop.tuning, lessonGates: on } });
}

async function start() {
  env = createFactoryEnv({ limits: { maxConcurrentSessions: 4 } });
  await enable("software_factory", { autoMerge: false });
}

describe("lessons into gates", () => {
  it("is off by default: no check is asked for or kept, and none can be made", async () => {
    await start();
    const first = await verifying("success", "Add a counter", 3);
    expect(reviewBrief(first.pr.ref.number)).not.toContain(LESSON_CHECKS_ASK);
    await review(first.id, withCheck(CHANGELOG, CHECK));
    const [lesson] = lessons();
    expect(lesson?.text).toBe(CHANGELOG);
    expect(lesson?.check).toBeUndefined();
    expect(() =>
      env.factory.gateLesson(env.project.id, lesson?.id ?? "", { command: CHECK }),
    ).toThrow(expect.objectContaining({ code: "lesson_gates_off" }));
  });

  it("keeps a proposed check and writes it as a project check at a person's request", async () => {
    await start();
    setGates(true);
    writeFileSync(configFile(), `${JSON.stringify({ setup: ["pnpm install"], extra: 1 })}\n`);
    const first = await verifying("success", "Add a counter", 3);
    expect(reviewBrief(first.pr.ref.number)).toContain(LESSON_CHECKS_ASK);
    await review(first.id, withCheck(CHANGELOG, CHECK));
    const [lesson] = lessons();
    expect(lesson?.check).toEqual({ command: CHECK });

    const res = env.factory.gateLesson(env.project.id, lesson?.id ?? "", { command: CHECK });
    expect(res.added).toEqual([{ command: CHECK, name: CHANGELOG, kind: "other", stage: "pr" }]);
    expect(res.lesson.gate).toMatchObject({ command: CHECK, stage: "pr" });
    // Every other key of the file stays; the check is added once.
    expect(config()).toMatchObject({ setup: ["pnpm install"], extra: 1 });
    expect(config().checks).toHaveLength(1);
    const again = env.factory.gateLesson(env.project.id, lesson?.id ?? "", { command: CHECK });
    expect(again.added).toEqual([]);
    expect(config().checks).toHaveLength(1);

    // Undo: take the check out of the file (the new gate would otherwise hold the next review).
    writeFileSync(configFile(), `${JSON.stringify({ ...config(), checks: [] })}\n`);
    // A later proposal doesn't replace the gate a person made.
    const second = await verifying("success", "Add a timer", 4);
    await review(second.id, withCheck(CHANGELOG, "echo other"));
    expect(lessons()[0]?.check).toEqual({ command: CHECK });
    expect(lessons()[0]?.gate?.command).toBe(CHECK);
  });

  it("switching it off keeps checks already written and stops new ones", async () => {
    await start();
    setGates(true);
    const first = await verifying("success", "Add a counter", 3);
    await review(first.id, withCheck(CHANGELOG, CHECK));
    const id = lessons()[0]?.id ?? "";
    env.factory.gateLesson(env.project.id, id, { command: CHECK, name: "Changelog" });
    setGates(false);
    expect(config().checks).toEqual([
      { command: CHECK, name: "Changelog", kind: "other", stage: "pr" },
    ]);
    writeFileSync(configFile(), `${JSON.stringify({ ...config(), checks: [] })}\n`);
    const second = await verifying("success", "Add a timer", 4);
    expect(reviewBrief(second.pr.ref.number)).toContain("independent reviewer");
    expect(reviewBrief(second.pr.ref.number)).not.toContain(LESSON_CHECKS_ASK);
  });
});
