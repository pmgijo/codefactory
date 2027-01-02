import { z } from "zod";
import { Id, Timestamp } from "./common";

/**
 * How Product Studio helps the person write the project's vision file: a brainstorm that ends in
 * a draft, and a check that each goal is specific enough to compare the code with. The vision
 * itself stays the file (`.codefactory/VISION.md`, §10.1).
 */

const Text = (max: number) => z.string().trim().max(max);

/** How long a drafted vision aims to be; the background beyond it is what `visionForReading` cuts. */
export const STUDIO_VISION_READ_MAX = 8_000;

/** Turns one vision brainstorm holds. None is dropped, so nothing the person said gets lost. */
export const STUDIO_VISION_TURNS_MAX = 60;

/**
 * The agent's draft of the vision file, from the person's paragraph or their brainstorm (`from`)
 * and the file as it stands: the whole Markdown, for them to review and save in the vision
 * editor. `drafting` while the agent writes; `failed` with `error` if it couldn't. Saving the
 * file is the approval; the draft is then discarded.
 */
export const StudioVisionDraft = z.object({
  from: z.enum(["paragraph", "talk"]).default("paragraph"),
  /** Empty for a draft from the brainstorm. */
  paragraph: Text(8_000),
  contents: z.string().max(200_000).default(""),
  status: z.enum(["drafting", "ready", "failed"]),
  error: z.string().nullable().default(null),
  updatedAt: Timestamp,
});
export type StudioVisionDraft = z.infer<typeof StudioVisionDraft>;

/** What a vision brainstorm makes sure to cover. */
export const StudioVisionTopic = z.enum([
  "users",
  "journeys",
  "rules",
  "messages",
  "scope",
  "quality",
]);
export type StudioVisionTopic = z.infer<typeof StudioVisionTopic>;

/** The person's word on something the agent suggested; it stays a suggestion while `open`. */
export const StudioVisionIdeaAnswer = z.enum(["open", "yes", "no", "later"]);
export type StudioVisionIdeaAnswer = z.infer<typeof StudioVisionIdeaAnswer>;

/** A spot in the product's code that looks unfinished: where it is, and what is seen there. */
export const StudioCodeClue = z.object({
  at: z.string().max(500),
  says: z.string().max(300),
});
export type StudioCodeClue = z.infer<typeof StudioCodeClue>;

export const StudioVisionIdea = z.object({
  id: Id,
  text: Text(600).min(1),
  /** What in the code it comes from; null when it comes from the conversation. */
  clue: StudioCodeClue.nullable().default(null),
  answer: StudioVisionIdeaAnswer.default("open"),
});
export type StudioVisionIdea = z.infer<typeof StudioVisionIdea>;

/** What the person said, and the agent's reply: one next question, and things to consider. */
export const StudioVisionTurn = z.object({
  id: Id,
  said: Text(8_000).min(1),
  status: z.enum(["thinking", "done", "failed"]),
  reply: z.string().max(4_000).default(""),
  /** Empty when the agent has nothing left to ask. */
  question: z.string().max(1_000).default(""),
  /** What in the code the question is about, when it is. */
  clue: StudioCodeClue.nullable().default(null),
  ideas: z.array(StudioVisionIdea).max(5).default([]),
  error: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioVisionTurn = z.infer<typeof StudioVisionTurn>;

export const StudioVisionTalk = z.object({
  turns: z.array(StudioVisionTurn).max(STUDIO_VISION_TURNS_MAX).default([]),
  covered: z.array(StudioVisionTopic).default([]),
});
export type StudioVisionTalk = z.infer<typeof StudioVisionTalk>;

/** A goal too general to check, what it leaves open, and clearer goals to put in its place. */
export const StudioVagueGoal = z.object({
  goal: Text(1_000).min(1),
  why: Text(600),
  better: z.array(Text(600).min(1)).max(5).default([]),
});
export type StudioVagueGoal = z.infer<typeof StudioVagueGoal>;

/** A drafted goal that says something the person didn't, their own words, and a closer goal. */
export const StudioChangedGoal = z.object({
  goal: Text(1_000).min(1),
  /** What they said, word for word; empty when they said nothing on it. */
  said: Text(600).default(""),
  why: Text(600),
  better: z.array(Text(600).min(1)).max(3).default([]),
});
export type StudioChangedGoal = z.infer<typeof StudioChangedGoal>;

/**
 * The last check of a vision's goals. Goals are held by their words, so a result stops applying
 * to a goal as soon as it is reworded. It only advises; saving never waits for it.
 */
export const StudioGoalCheck = z.object({
  status: z.enum(["checking", "done", "failed"]),
  /** The goals that were judged. */
  checked: z.array(z.string()).default([]),
  vague: z.array(StudioVagueGoal).default([]),
  /**
   * For a draft, the goals that say something the person didn't; empty when all match. Null when
   * they weren't compared: there was no draft, or it couldn't be done.
   */
  changed: z.array(StudioChangedGoal).nullable().default(null),
  error: z.string().nullable().default(null),
  at: Timestamp,
});
export type StudioGoalCheck = z.infer<typeof StudioGoalCheck>;

/** The vision itself is the project's vision file; the record keeps what helps write it. */
export const StudioVision = z.object({
  draft: StudioVisionDraft.nullable().default(null),
  talk: StudioVisionTalk.nullable().default(null),
  check: StudioGoalCheck.nullable().default(null),
  /** The vision as it was before the last save from Studio, for one step of Undo. */
  previous: z
    .object({ contents: z.string().max(200_000), at: z.string().max(40) })
    .nullable()
    .default(null),
});
export type StudioVision = z.infer<typeof StudioVision>;

/** Save the vision from Studio: on this computer only, never shared. */
export const SaveStudioVisionRequest = z.object({ contents: z.string().min(1).max(200_000) });
export type SaveStudioVisionRequest = z.infer<typeof SaveStudioVisionRequest>;

/** The `##` sections of a vision file, the way Studio shows them. */
export function visionSectionCount(markdown: string): number {
  return markdown.split(/\r?\n/).filter((l) => /^##\s+\S/.test(l)).length;
}

/** Say something in the vision brainstorm. */
export const SayInVisionTalkRequest = z.object({ text: Text(8_000).min(1) });
export type SayInVisionTalkRequest = z.infer<typeof SayInVisionTalkRequest>;

/** Answer one of the agent's suggestions. */
export const AnswerVisionIdeaRequest = z.object({ answer: StudioVisionIdeaAnswer });
export type AnswerVisionIdeaRequest = z.infer<typeof AnswerVisionIdeaRequest>;

/** Check the goals of this Markdown (what is in the editor, or the saved file). */
export const CheckVisionGoalsRequest = z.object({ contents: z.string().max(200_000) });
export type CheckVisionGoalsRequest = z.infer<typeof CheckVisionGoalsRequest>;
