import type { FactoryFileIssueRequestInit, Session } from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { ServiceError } from "../src/services/errors";
import {
  MATERIAL_SYSTEM,
  nonMaterialReviewNote,
  parseMaterial,
} from "../src/services/factory/scout-material";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";

/**
 * "Non-material changes only" (§10.1): the scout queues only work that changes nothing users see
 * or rely on; anything else becomes a held proposal for a person. And empty rounds: an empty
 * report says what was checked, and rounds that file nothing make the next one wait longer.
 */

let env: FactoryEnv;
afterEach(() => env?.close());

const tick = () => env.factory.tick(env.project.id);
const loop = () => env.factory.data.loopOrNew(env.project.id);
const session = (id: string | null | undefined) => env.repo.get(id as string);
const code = async (run: () => Promise<unknown>) =>
  run().then(
    () => "ok",
    (error: ServiceError) => error.code,
  );

const issue = (over: Partial<FactoryFileIssueRequestInit> = {}): FactoryFileIssueRequestInit => ({
  title: "Retry failed uploads",
  summary: "Uploads that fail on a network error are lost.",
  type: "bug",
  acceptanceCriteria: ["A failed upload is retried once"],
  priority: "normal",
  ...over,
});

/** A dark factory whose scout reviews by itself this round (no area reviewers). */
async function soloRound(nonMaterialOnly = true): Promise<Session> {
  env = createFactoryEnv({ limits: { maxConcurrentSessions: 3 } });
  env.factory.setMode(env.project.id, {
    mode: "dark_factory",
    limits: { ...env.project.factoryLimits, maxConcurrentSessions: 3 },
    tuning: { maxIssuesPerRound: 3, nonMaterialOnly },
  });
  await tick();
  const scout = session(loop().scout.sessionId);
  await env.factory.planRound(scout, { lenses: [] });
  return scout;
}

describe("the scout with non-material changes only", () => {
  it("queues a fix, and holds a feature as a proposal that never enters the queue", async () => {
    const scout = await soloRound();
    const fix = await env.factory.fileIssue(scout, issue());
    expect(fix.itemId).not.toBeNull();
    expect(env.factory.data.item(fix.itemId ?? "")?.stage).toBe("backlog");

    const feature = await env.factory.fileIssue(
      scout,
      issue({ title: "Add a dark theme", type: "feature" }),
    );
    expect(feature).toMatchObject({ itemId: null, proposal: true, filedThisRound: 2 });
    const filed = env.gh.issues.at(-1);
    expect(filed?.labels).toEqual([
      "codefactory-factory",
      "factory:feature",
      "factory:hold",
      "factory:proposal",
    ]);
    expect(filed?.body).toContain("Remove the `factory:hold` label to have it built");
    expect(loop().holds).toEqual([
      expect.objectContaining({ issueNumber: feature.issue?.number, by: "scout" }),
    ]);
    expect(loop().scout.round).toMatchObject({ filed: 1, proposed: 1 });
    // A retried call gets the same proposal back, not a second issue.
    const issues = env.gh.issues.length;
    expect(
      await env.factory.fileIssue(scout, issue({ title: "Add a dark theme", type: "feature" })),
    ).toMatchObject({ itemId: null, proposal: true });
    expect(env.gh.issues.length).toBe(issues);
    // Intake never takes the held proposal in.
    await tick();
    expect(env.factory.data.items(env.project.id).map((i) => i.title)).toEqual([
      "Retry failed uploads",
    ]);
  });

  it("holds work the scout says changes behaviour, or the model reads as material", async () => {
    const scout = await soloRound();
    await env.factory.fileIssue(
      scout,
      issue({ title: "Rename the --force flag", changesBehaviour: true }),
    );
    expect(env.gh.issues.at(-1)?.labels).toContain("factory:proposal");

    // Filed as a "bug", but the materiality check reads a product change.
    env.model = async (system) =>
      system === MATERIAL_SYSTEM
        ? '{"material":true,"reason":"It changes the default export format."}'
        : null;
    const disguised = await env.factory.fileIssue(
      scout,
      issue({ title: "Export uses the wrong default format" }),
    );
    expect(disguised).toMatchObject({ itemId: null, proposal: true });
    expect(loop().holds.at(-1)?.reason).toContain("It changes the default export format");
    expect(loop().scout.round?.proposed).toBe(2);
    // The round's limit counts proposals too.
    expect(await code(() => env.factory.fileIssue(scout, issue({ title: "One more" })))).toBe("ok");
    expect(await code(() => env.factory.fileIssue(scout, issue({ title: "Too many" })))).toBe(
      "round_limit",
    );
  });

  it("files a feature as before when the switch is off", async () => {
    const scout = await soloRound(false);
    const feature = await env.factory.fileIssue(
      scout,
      issue({ title: "Add a dark theme", type: "feature" }),
    );
    expect(feature.itemId).not.toBeNull();
    expect(env.gh.issues.at(-1)?.labels).not.toContain("factory:hold");
  });

  it("tells the reviewer of the scout's work to reject a material change", () => {
    const on = { tuning: { nonMaterialOnly: true } } as Parameters<typeof nonMaterialReviewNote>[1];
    const off = { tuning: { nonMaterialOnly: false } } as typeof on;
    expect(nonMaterialReviewNote({ source: "discovery" }, on)).toContain("`reject` it");
    expect(nonMaterialReviewNote({ source: "discovery" }, off)).toBeNull();
    expect(nonMaterialReviewNote({ source: "issue" }, on)).toBeNull();
  });

  it("reads the model's materiality answer", () => {
    expect(parseMaterial('{"material":false,"reason":"A refactor."}')).toEqual({
      material: false,
      reason: "A refactor.",
    });
    expect(parseMaterial('sure: {"material":true}')).toEqual({ material: true, reason: "" });
    expect(parseMaterial('{"material":"yes"}')).toBeNull();
    expect(parseMaterial(null)).toBeNull();
  });
});

describe("empty scout rounds", () => {
  it("asks an empty report what was checked, and backs off after rounds that file nothing", async () => {
    env = createFactoryEnv({ limits: { maxConcurrentSessions: 3 } });
    env.factory.setMode(env.project.id, {
      mode: "dark_factory",
      limits: { ...env.project.factoryLimits, maxConcurrentSessions: 3 },
      tuning: { discoveryPerRound: 1, maxIssuesPerRound: 1 },
    });
    await tick();
    const scout = session(loop().scout.sessionId);
    await env.factory.planRound(scout, {
      lenses: [{ area: "architecture", focus: "the storage layer" }],
    });
    await tick();
    const lens = session(loop().scout.round?.lenses[0]?.sessionId);
    // Its brief points it at the project's design docs.
    expect(JSON.stringify(env.starts.at(-1))).toContain("architecture or design docs");
    expect(await code(() => env.factory.reportFindings(lens, []))).toBe("checked_required");
    await env.factory.reportFindings(lens, [], "src/db and src/events against docs/DESIGN.md");
    await env.setStatus(lens.id, "idle");
    await tick();
    // The scout sees what was checked when it decides what to file.
    expect(env.messages.at(-1)?.text).toContain(
      "architecture: src/db and src/events against docs/DESIGN.md",
    );
    await env.setStatus(scout.id, "idle");
    await tick();
    expect(loop().scout).toMatchObject({
      round: null,
      emptyRounds: 1,
      areaHistory: { architecture: { found: 0 } },
    });
    const status = await env.factory.status(env.project.id);
    expect(status.scout).toMatchObject({ emptyRounds: 1, nonMaterialOnly: true, proposals: 0 });
  });
});
