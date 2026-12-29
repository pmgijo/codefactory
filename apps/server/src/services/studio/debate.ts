import { randomUUID } from "node:crypto";
import type {
  StudioAnswer,
  StudioDebater,
  StudioDebateTurn,
  StudioDecision,
  StudioDispute,
  StudioSpecialist,
  StudioUsage,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson } from "./ask";
import {
  critiquePrompt,
  firstLine,
  respondPrompt,
  revisePrompt,
  settlePrompt,
} from "./debate-prompts";
import { someText, text, upTo } from "./lenient";
import { Answers, Asked, mergeAnswers, sortQuestions } from "./questions";
import { specialist } from "./specialists";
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
  /** Who the product's users are, so the specialists judge for them; empty to let them infer. */
  users?: string[];
  /** The specialists who critique it; all four when absent. */
  critics?: StudioSpecialist[];
}

export interface DebateResult<T> {
  answer: T;
  decision: StudioDecision;
  /** Ids of the turns, for the changes they lead to. */
  turns: string[];
  /** What the panel couldn't settle, for the person to decide. */
  disputes: StudioDispute[];
}

const DEBATERS: StudioSpecialist[] = ["experience", "policy", "codebase", "users"];

/** Rounds in all: one critique of the draft, then one answer to the revision. */
const MAX_ROUNDS = 2;

const Critique = z.object({
  verdict: z.enum(["agree", "concern", "object"]).catch("concern"),
  /** For a concern after a revision: who can settle it (see `StudioDebateTurn.concern`). */
  kind: z.enum(["revise", "human", "minor"]).catch("revise").default("revise"),
  line: text(1_000).default(""),
  points: upTo(someText(1_000), 8).default([]),
  evidence: upTo(z.string(), 40).default([]),
});

const Decision = z
  .object({
    agreed: text(2_000).default(""),
    disagreed: text(2_000).default(""),
    answers: Answers,
  })
  .default({ agreed: "", disagreed: "", answers: [] });

const Specialist = z.enum(["experience", "policy", "codebase", "users"]);

const Revised = z.object({
  decision: Decision,
  /** Concerns the lead didn't take, to put back to the specialist who raised them. */
  open: z
    .array(z.object({ who: Specialist, concern: someText(1_000) }))
    .transform((a) => a.slice(0, 8))
    .default([])
    .catch([]),
});

const Settled = z.object({
  decision: Decision,
  disputes: Asked,
});

const decided = (a: StudioAnswer) => `Decided: ${a.question} ${a.answer}`;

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
  const start = (
    step: StudioDebateTurn["step"],
    who: StudioDebater,
    round = 1,
  ): StudioDebateTurn => {
    const t: StudioDebateTurn = {
      id: randomUUID(),
      step,
      round,
      who,
      about: input.about,
      capabilityId: input.capabilityId,
      status: "running",
      verdict: null,
      concern: null,
      line: "",
      points: [],
      evidence: [],
      usage: null,
      raw: "",
      at: at(),
      endedAt: null,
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
  const retrying = (t: StudioDebateTurn) => (why: string) =>
    log.turn({ ...t, line: `First try failed (${why}); trying once more` });
  const draft = await askJson(
    studio,
    input.projectId,
    input.job,
    input.system,
    input.brief,
    input.schema,
    { onUsage: withUsage(draftTurn), onRetry: retrying(draftTurn) },
  );
  if (!draft.ok) {
    log.turn({ ...draftTurn, status: "failed", line: draft.error, raw: draft.raw ?? "" });
    return { error: draft.error };
  }
  const drafted = input.describe(draft.data);
  log.turn({ ...draftTurn, status: "done", line: firstLine(drafted), points: [] });

  // 2. Each specialist critiques it, side by side.
  const critiques = await Promise.all(
    (input.critics ?? DEBATERS).map(async (who) => {
      const s = specialist(who, input.users);
      const turn = start("critique", who);
      const asked = await askJson(
        studio,
        input.projectId,
        `studio.debate.${who}`,
        CRITIC_SYSTEM,
        critiquePrompt(s.who, s.lens, input.about, drafted, input.material),
        Critique,
        { onUsage: withUsage(turn), onRetry: retrying(turn) },
      );
      if (!asked.ok) {
        log.turn({ ...turn, status: "failed", line: asked.error, raw: asked.raw ?? "" });
        return null;
      }
      const done: StudioDebateTurn = {
        ...turn,
        status: "done",
        verdict: asked.data.verdict,
        line: asked.data.line || asked.data.points[0] || "No comment.",
        points: asked.data.points,
        evidence: asked.data.evidence,
      };
      log.turn(done);
      return done;
    }),
  );
  const heard = critiques.filter((c): c is StudioDebateTurn => c !== null);

  // 3. The lead revises the draft with the critiques, and names the concerns it didn't take.
  const reviseTurn = start("revise", "lead");
  const revised =
    heard.length === 0
      ? null
      : await askJson(
          studio,
          input.projectId,
          `${input.job}.revise`,
          input.system,
          revisePrompt(input.brief, drafted, heard),
          z.intersection(input.schema, Revised),
          { onUsage: withUsage(reviseTurn), onRetry: retrying(reviseTurn) },
        );
  if (!revised?.ok) {
    const decision: StudioDecision = {
      agreed: "The draft stands: the panel couldn't settle on changes to it.",
      disagreed: heard
        .filter((c) => c.verdict !== "agree")
        .map((c) => c.line)
        .join(" "),
      answers: [],
      runId: input.runId,
    };
    log.turn({
      ...reviseTurn,
      status: revised ? "failed" : "done",
      line: revised && !revised.ok ? revised.error : decision.agreed,
    });
    const agreeTurn = start("agree", "lead");
    log.turn({ ...agreeTurn, status: "done", line: decision.agreed });
    return { answer: draft.data, decision, turns, disputes: [] };
  }
  const r = revised.data as z.infer<typeof Revised>;
  let open = r.open.filter((o) => heard.some((c) => c.who === o.who));
  log.turn({
    ...reviseTurn,
    status: "done",
    line: r.decision.agreed || "Revised the draft with the panel's points.",
    points: open.map((o) => `Open with ${o.who}: ${o.concern}`),
  });

  // 4. Rounds 2 and 3, only while concerns are open: those specialists answer the revision and
  // say what kind each concern left is. What the lead can fix goes back to it for another
  // revision; only what needs the person reaches them, and minor points stay notes.
  let answer = revised.data as T;
  let agreedLine = r.decision.agreed;
  let answers = r.decision.answers;
  const human: StudioDebateTurn[] = [];
  const notes: string[] = [];
  let lastRound = 1;
  for (let round = 2; open.length > 0 && round <= MAX_ROUNDS; round++) {
    lastRound = round;
    const answerText = input.describe(answer);
    const askers = [...new Set(open.map((o) => o.who))];
    const responses = (
      await Promise.all(
        askers.map(async (who) => {
          const s = specialist(who, input.users);
          const turn = start("respond", who, round);
          const mine = open.filter((o) => o.who === who);
          const asked = await askJson(
            studio,
            input.projectId,
            `studio.debate.${who}`,
            CRITIC_SYSTEM,
            respondPrompt(s.who, s.lens, input.about, answerText, mine),
            Critique,
            { onUsage: withUsage(turn), onRetry: retrying(turn) },
          );
          if (!asked.ok) {
            log.turn({ ...turn, status: "failed", line: asked.error, raw: asked.raw ?? "" });
            return null;
          }
          const done: StudioDebateTurn = {
            ...turn,
            status: "done",
            verdict: asked.data.verdict,
            concern: asked.data.verdict === "agree" ? null : asked.data.kind,
            line: asked.data.line || asked.data.points[0] || "No comment.",
            points: asked.data.points,
            evidence: asked.data.evidence,
          };
          log.turn(done);
          return done;
        }),
      )
    ).filter((c): c is StudioDebateTurn => c !== null);
    const still = responses.filter((c) => c.verdict !== "agree");
    human.push(...still.filter((c) => c.concern === "human"));
    notes.push(...still.filter((c) => c.concern === "minor").map((c) => c.line));
    const revisable = still.filter((c) => c.concern === "revise");
    if (revisable.length === 0) break;
    // Out of rounds: what the lead could still polish is a note. Only a decision that is really
    // the person's reaches them.
    if (round === MAX_ROUNDS) {
      notes.push(...revisable.map((c) => c.line));
      break;
    }
    const again = start("revise", "lead", round);
    log.turn({
      ...again,
      line: `Round ${round + 1} of up to ${MAX_ROUNDS}: revising for ${revisable.length} ${revisable.length === 1 ? "concern" : "concerns"}`,
    });
    const res = await askJson(
      studio,
      input.projectId,
      `${input.job}.revise`,
      input.system,
      revisePrompt(input.brief, answerText, revisable),
      z.intersection(input.schema, Revised),
      { onUsage: withUsage(again), onRetry: retrying(again) },
    );
    if (!res.ok) {
      log.turn({ ...again, status: "failed", line: res.error, raw: res.raw ?? "" });
      notes.push(...revisable.map((c) => c.line));
      break;
    }
    const rr = res.data as z.infer<typeof Revised>;
    answer = res.data as T;
    agreedLine = rr.decision.agreed || agreedLine;
    answers = mergeAnswers(answers, rr.decision.answers);
    open = rr.open.filter((o) => revisable.some((c) => c.who === o.who));
    log.turn({
      ...again,
      status: "done",
      line: rr.decision.agreed || "Revised the draft with the panel's points.",
      points: open.map((o) => `Open with ${o.who}: ${o.concern}`),
    });
  }

  // 5. The panel agrees. With nothing left for the person, the latest revision is the answer;
  // otherwise the lead settles once more and turns what is left into questions for them.
  const agreeTurn = start("agree", "lead", lastRound);
  if (human.length === 0) {
    const decision: StudioDecision = {
      agreed: agreedLine,
      // Notes stay with the debate: they are not something the panel still disputes.
      disagreed: r.decision.disagreed,
      answers,
      runId: input.runId,
    };
    log.turn({
      ...agreeTurn,
      status: "done",
      line: decision.agreed || "The panel agreed the revised draft.",
      points: [...answers.map(decided), ...notes.map((n) => `Note: ${n}`)].slice(0, 20),
    });
    return { answer, decision, turns, disputes: [] };
  }
  const answerText = input.describe(answer);
  const settled = await askJson(
    studio,
    input.projectId,
    `${input.job}.agree`,
    input.system,
    settlePrompt(input.brief, answerText, human),
    z.intersection(input.schema, Settled),
    { onUsage: withUsage(agreeTurn), onRetry: retrying(agreeTurn) },
  );
  const fallback: StudioDispute[] = human.map((c) => ({
    title: `${input.about}: ${c.line}`.slice(0, 400),
    risk: null,
    context: "",
    positions: [
      { who: c.who, says: c.line, recommended: false },
      { who: "lead", says: agreedLine || "The revised draft stands.", recommended: false },
    ],
  }));
  const d = settled.ok ? (settled.data as z.infer<typeof Settled>) : null;
  // The panel answers what puts nothing at risk; only a failed answer asks as it stands.
  const sorted = d ? sortQuestions(d.disputes) : { ask: fallback, answered: [] };
  const disputes = sorted.ask;
  answers = mergeAnswers(answers, d?.decision.answers ?? [], sorted.answered);
  const decision: StudioDecision = {
    agreed: d?.decision.agreed || agreedLine,
    disagreed: d ? d.decision.disagreed : human.map((c) => c.line).join(" "),
    answers,
    runId: input.runId,
  };
  log.turn({
    ...agreeTurn,
    status: "done",
    line: decision.agreed || "The panel agreed most of it.",
    points: [...disputes.map((x) => `Needs your decision: ${x.title}`), ...answers.map(decided)],
  });
  return { answer: (settled.ok ? settled.data : answer) as T, decision, turns, disputes };
}
