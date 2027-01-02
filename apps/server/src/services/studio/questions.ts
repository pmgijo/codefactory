import type { StudioAnswer, StudioDispute } from "@codefactory/contracts";
import { z } from "zod";
import { someText, text } from "./lenient";

/**
 * Who answers what a debate leaves open: the panel, unless a wrong answer would cost money, break
 * the law or a policy, give someone the wrong access or break a promise. The rule is kept here, not
 * only in the prompts: a question that names no such risk never reaches the person.
 */

/** The choices the panel made itself, as a lead lists them in its answer. */
export const Answers = z
  .array(z.object({ question: someText(400), answer: someText(1_000), why: text(400).default("") }))
  .transform((a) => a.slice(0, 6))
  .default([])
  .catch([]);

/** A question the lead wants to ask, with the answers it drafted for it. */
export const Asked = z
  .array(
    z.object({
      title: someText(400),
      risk: z.enum(["money", "law", "access", "promise"]).nullable().default(null).catch(null),
      context: text(1_000).default(""),
      positions: z
        .array(
          z.object({
            who: z.enum(["lead", "experience", "policy", "codebase", "users"]),
            says: someText(1_000),
            recommended: z.boolean().default(false).catch(false),
          }),
        )
        .min(1)
        .transform((a) => a.slice(0, 6)),
    }),
  )
  .transform((a) => a.slice(0, 8))
  .default([])
  .catch([]);

/** Splits what the lead would ask into the person's questions and what the panel answers itself. */
export function sortQuestions(asked: z.infer<typeof Asked>): {
  ask: StudioDispute[];
  answered: StudioAnswer[];
} {
  const ask: StudioDispute[] = [];
  const answered: StudioAnswer[] = [];
  for (const q of asked) {
    const best =
      q.positions.find((p) => p.recommended) ??
      q.positions.find((p) => p.who === "lead") ??
      q.positions[0];
    if (!best) continue;
    // Exactly one drafted answer, and first, so the person sees it before the alternatives.
    if (q.risk)
      ask.push({
        ...q,
        positions: [
          { ...best, recommended: true },
          ...q.positions.filter((p) => p !== best).map((p) => ({ ...p, recommended: false })),
        ],
      });
    else
      answered.push({
        question: q.title,
        answer: best.says,
        why: "Low risk, and easy to change later.",
      });
  }
  return { ask, answered };
}

/** Every choice made over the rounds, the latest answer to each question. */
export function mergeAnswers(...rounds: StudioAnswer[][]): StudioAnswer[] {
  const by = new Map<string, StudioAnswer>();
  for (const a of rounds.flat()) by.set(a.question.trim().toLowerCase(), a);
  return [...by.values()].slice(-12);
}
