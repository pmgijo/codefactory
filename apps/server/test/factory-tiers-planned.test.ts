import {
  type FactoryAnalysisReport,
  FactoryPlanSubmission,
  type Session,
  type UserInput,
} from "@codefactory/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";
import { NO_QUESTIONS } from "./support/interview";

// A model per step on a planned feature (§15.4): the analysis and its plan run on the Strong
// tier, each part on the Mid tier. The factory env's scripted sessions have no model change, so
// this file gives its env one, as factory-tiers-switch.test.ts does.

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable } = factorySteps(() => env);

const strong = { provider: "claude", model: "opus" };
const mid = { provider: "claude", model: "sonnet" };

const ANALYSIS: FactoryAnalysisReport = {
  decision: "plan",
  summary: "Too large for one go",
  spec: "An export in two steps",
  acceptanceCriteria: ["A CSV downloads", "Columns match the table"],
  interview: NO_QUESTIONS,
};
const part = (title: string, criteria: string[]) => ({
  title,
  summary: `${title}, built`,
  criteria,
  proof: criteria.map((criterion) => ({ criterion, how: `a test of ${criterion}` })),
});

function script(live: boolean) {
  const seen = { sent: [] as UserInput[], models: [] as Array<[string, string | null]> };
  const sessions = env.sessions as unknown as {
    send: (id: string, req: { input: UserInput }, from?: string) => Promise<unknown>;
    update: (id: string, req: { model?: string | null }) => Promise<unknown>;
  };
  const send = sessions.send.bind(sessions);
  sessions.send = async (id, req, from) => {
    seen.sent.push(req.input);
    return send(id, req, from);
  };
  sessions.update = async (id, req) => {
    seen.models.push([id, req.model ?? null]);
    return env.repo.update(id, (s) => ({ ...s, model: req.model ?? null }));
  };
  (env.factory.ctx.sessions as { canSwitchModel: (p: string) => boolean }).canSwitchModel = () =>
    live;
  return seen;
}

async function planned(tuning: object, live = true) {
  env = createFactoryEnv();
  const seen = script(live);
  enable("dark_factory", { tuning });
  const issue = env.gh.openIssue({
    projectId: env.project.id,
    title: "Export invoices as CSV",
    author: "codefactory",
    labels: ["enhancement"],
  });
  await tick();
  const id = env.factory.data.items(env.project.id).find((i) => i.issue?.number === issue.number)
    ?.id as string;
  const builder = (): Session => env.repo.get(item(id).builderSessionId as string);
  await env.factory.submitAnalysis(builder(), ANALYSIS);
  const res = await env.factory.submitPlan(
    builder(),
    FactoryPlanSubmission.parse({
      parts: [part("CSV writer", ["C2"]), part("Download button", ["C1"])],
    }),
  );
  await env.setStatus(builder().id, "idle");
  await tick();
  return { id, seen, res, builder };
}

describe("a planned feature's models", () => {
  it("plans on the strong tier, then builds Part 1 on mid, recorded", async () => {
    const { id, seen, res, builder } = await planned({ tiers: { strong, mid, small: null } });
    expect(res.next).toMatch(/own turn/);
    expect(item(id).plan).toMatchObject({ phase: "building", current: 0 });
    expect(builder().model).toBe("sonnet");
    const turn = seen.sent.find((m) => /\*\*Part 1 of 2\*\*/.test(m.text));
    expect(turn?.tier).toMatchObject({
      step: "implement_feature",
      tier: "strong",
      ranOn: "mid",
      outcome: "chosen",
      model: "sonnet",
    });
  });

  it("keeps the model where the provider can't switch, and says so", async () => {
    const { seen, builder } = await planned({ tiers: { strong, mid, small: null } }, false);
    expect(builder().model).toBe("opus");
    const turn = seen.sent.find((m) => /\*\*Part 1 of 2\*\*/.test(m.text));
    expect(turn?.tier).toMatchObject({ outcome: "kept", model: "opus" });
  });

  it("sends Part 1 in the plan's own answer, with no record, when no tier is set", async () => {
    const { res, seen } = await planned({});
    expect(res.next).toMatch(/\*\*Part 1 of 2\*\*/);
    expect(seen.sent.filter((m) => m.tier)).toEqual([]);
  });
});
