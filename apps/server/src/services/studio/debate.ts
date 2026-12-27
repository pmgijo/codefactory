import { randomUUID } from "node:crypto";
import type {
  StudioDebater,
  StudioDebateTurn,
  StudioDecision,
  StudioSpecialist,
  StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import { SPECIALISTS } from "./specialists";
import type { StudioService } from "./studio-service";

/**
 * A bounded debate among Studio's specialists, the way a synthesis settles the map and each
 * capability's breakdown: the lead analyst drafts, the four specialists critique it side by side
 * (one round), and the lead settles on a final answer, saying what was agreed and where the
 * specialists still disagree. Every turn is kept, so the person can see how the outcome was
 * reached and which evidence each point rests on.
 */

/** Where a debate writes its turns and usage (the synthesis run). */
export interface DebateLog {
  turn(turn: StudioDebateTurn): void;
  usage(usage: StudioUsage): void;
}

export interface DebateInput<T> {
  projectId: string;
  runId: string;
  /** What is debated, for the person: "The map", or a capability's name. */
  about: string;
  capabilityId: string | null;
  /** The job name of the draft and final calls, such as `studio.map`. */
  job: string;
  system: string;
  /** The lead's brief: what to answer and the JSON shape, with all the material. */
  brief: string;
  /** What the specialists read beside the draft (evidence, outline). */
  material: string;
  schema: z.ZodType<T>;
  /** The draft as plain text for the specialists. */
  describe: (draft: T) => string;
}

export interface DebateResult<T> {
  answer: T;
  decision: StudioDecision;
  /** Ids of the turns, for the changes they lead to. */
  turns: string[];
}

const DEBATERS: StudioSpecialist[] = ["experience", "policy", "codebase", "users"];

const Critique = z.object({
  verdict: z.enum(["agree", "concern", "object"]).catch("concern"),
  line: z.string().trim().min(1).max(1_000),
  points: z.array(z.string().trim().min(1).max(1_000)).max(8).default([]),
  evidence: z.array(z.string()).max(40).default([]),
});

const Settled = z.object({
  decision: z
    .object({
      agreed: z.string().trim().max(2_000).default(""),
      disagreed: z.string().trim().max(2_000).default(""),
    })
    .default({ agreed: "", disagreed: "" }),
});

const CRITIC_SYSTEM = [
  "You are one specialist on a product team's review panel. Critique the draft from your angle only.",
  "Answer with one JSON object and nothing else.",
].join(" ");

export async function debate<T>(
  studio: StudioService,
  log: DebateLog,
  input: DebateInput<T>,
): Promise<DebateResult<T> | { error: string }> {
  const turns: string[] = [];
  const at = () => studio.now().toISOString();
  const start = (step: StudioDebateTurn["step"], who: StudioDebater): StudioDebateTurn => {
    const t: StudioDebateTurn = {
      id: randomUUID(),
      step,
      who,
      about: input.about,
      capabilityId: input.capabilityId,
      status: "running",
      verdict: null,
      line: "",
      points: [],
      evidence: [],
      usage: null,
      at: at(),
    };
    turns.push(t.id);
    log.turn(t);
    return t;
  };
  const withUsage = (t: { usage: StudioUsage | null }) => (u: StudioUsage) => {
    t.usage = u;
    log.usage(u);
  };

  // 1. The lead drafts.
  const draftTurn = start("draft", "lead");
  const draft = await askJson(
    studio,
    input.projectId,
    input.job,
    input.system,
    input.brief,
    input.schema,
    {
      onUsage: withUsage(draftTurn),
    },
  );
  if (!draft.ok) {
    log.turn({ ...draftTurn, status: "failed", line: draft.error });
    return { error: draft.error };
  }
  const drafted = input.describe(draft.data);
  log.turn({ ...draftTurn, status: "done", line: firstLine(drafted), points: [] });

  // 2. Each specialist critiques it, side by side.
  const critiques = await Promise.all(
    DEBATERS.map(async (who) => {
      const s = SPECIALISTS[who];
      const turn = start("critique", who);
      const asked = await askJson(
        studio,
        input.projectId,
        `studio.debate.${who}`,
        CRITIC_SYSTEM,
        critiquePrompt(s.who, s.lens, input.about, drafted, input.material),
        Critique,
        { onUsage: withUsage(turn) },
      );
      if (!asked.ok) {
        log.turn({ ...turn, status: "failed", line: asked.error });
        return null;
      }
      const done: StudioDebateTurn = {
        ...turn,
        status: "done",
        verdict: asked.data.verdict,
        line: asked.data.line,
        points: asked.data.points,
        evidence: asked.data.evidence,
      };
      log.turn(done);
      return done;
    }),
  );
  const heard = critiques.filter((c): c is StudioDebateTurn => c !== null);

  // 3. The lead settles: the final answer, what was agreed and what is still disputed.
  const settleTurn = start("agree", "lead");
  const finalSchema = z.intersection(input.schema, Settled);
  const settled =
    heard.length === 0
      ? null
      : await askJson(
          studio,
          input.projectId,
          `${input.job}.agree`,
          input.system,
          settlePrompt(input.brief, drafted, heard),
          finalSchema,
          { onUsage: withUsage(settleTurn) },
        );
  if (!settled?.ok) {
    const decision: StudioDecision = {
      agreed: "The draft stands: the panel couldn't settle on changes to it.",
      disagreed: heard
        .filter((c) => c.verdict !== "agree")
        .map((c) => c.line)
        .join(" "),
      runId: input.runId,
    };
    log.turn({ ...settleTurn, status: "done", verdict: null, line: decision.agreed });
    return { answer: draft.data, decision, turns };
  }
  const { decision: d } = settled.data as z.infer<typeof Settled>;
  const decision: StudioDecision = { agreed: d.agreed, disagreed: d.disagreed, runId: input.runId };
  log.turn({
    ...settleTurn,
    status: "done",
    line: d.agreed || "The panel agreed the draft.",
    points: d.disagreed ? [`Still disputed: ${d.disagreed}`] : [],
  });
  return { answer: settled.data as T, decision, turns };
}

const firstLine = (text: string) =>
  text
    .split("\n")
    .find((l) => l.trim())
    ?.slice(0, 1_000) ?? "";

function critiquePrompt(who: string, lens: string, about: string, draft: string, material: string) {
  return [
    `You are ${who}. Your angle: ${lens}.`,
    "",
    `The lead analyst drafted this for "${about}". Critique it from your angle only:`,
    '- "verdict": "agree" (it holds up), "concern" (it needs changes) or "object" (it is wrong).',
    '- "line": one sentence with your main point.',
    '- "points": up to 8 specific changes: what to add, merge, split, rename or drop, and why.',
    '- "evidence": the ids of the evidence (in brackets below) your points rest on.',
    "Don't repeat the draft. Say plainly when the evidence doesn't cover something.",
    "",
    'Answer as {"verdict", "line", "points": ["..."], "evidence": ["..."]}.',
    "",
    "## The draft",
    draft,
    "",
    material,
  ].join("\n");
}

function settlePrompt(brief: string, draft: string, critiques: StudioDebateTurn[]) {
  return [
    "You drafted the answer below, and the panel critiqued it. Settle the final answer: take each point that the evidence supports, and keep the draft where it doesn't.",
    'Answer with the same JSON shape as the brief asks, plus "decision": {"agreed": "two or three sentences on what the panel agreed and what changed from the draft", "disagreed": "where a specialist still disagrees and why, or empty"}.',
    "",
    "## Your draft",
    draft,
    "",
    "## The panel",
    ...critiques.map(
      (c) =>
        `### ${c.who} (${c.verdict})\n${c.line}${c.points.map((p) => `\n- ${p}`).join("")}${c.evidence.length ? `\nEvidence: ${c.evidence.join(", ")}` : ""}`,
    ),
    "",
    "## The brief",
    brief,
  ].join("\n");
}
