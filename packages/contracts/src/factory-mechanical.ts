import { z } from "zod";
import { Timestamp } from "./common";
import type { ClarifyStanding } from "./factory-flows";
import { type Interview, interviewCounts, interviewLine } from "./factory-interview";

/**
 * Mechanical work (§10.1): a feature with nothing to ask and nothing to plan (a rename, a
 * dependency bump, a move of files, one change applied the same way in many places). A person
 * marks it, on the item before it starts or with the {@link MECHANICAL_LABEL} label on its issue,
 * and it skips Clarify: the analyst hands in no interview. Gates, the review and every merge check
 * still run in full. The analyst can hand the mark back (`needs_clarify`), and the item then runs
 * the ordinary feature flow from Clarify.
 */

/** The issue label that marks a feature mechanical. Like every label, it grants no trust. */
export const MECHANICAL_LABEL = "codefactory-mechanical";

/** Who marked an item mechanical, how and when, and whether the analyst handed the mark back. */
export const FactoryMechanical = z.object({
  /** `user`: a person, on the item in CodeFactory; `label`: the issue's label. */
  by: z.enum(["user", "label"]),
  /** The GitHub login of whoever marked it, when known; null otherwise. */
  login: z.string().nullable().default(null),
  at: Timestamp,
  /**
   * When the analyst handed the mark back (`needs_clarify`); null while it holds. A mark handed
   * back stays on record, cleared, so the item keeps who marked it.
   */
  clearedAt: Timestamp.nullable().default(null),
  /** The analyst's reason for handing it back. */
  clearedReason: z.string().max(2_000).nullable().default(null),
});
export type FactoryMechanical = z.infer<typeof FactoryMechanical>;

/** Whether an item is marked mechanical now (not handed back). */
export function isMechanical(item: { mechanical?: FactoryMechanical | null }): boolean {
  return Boolean(item.mechanical && !item.mechanical.clearedAt);
}

/**
 * Mark an item mechanical, or take the mark off (`POST .../mechanical`). Only before its work
 * starts (a candidate or queued item); refused after (409 `item_started`).
 */
export const FactoryMechanicalRequest = z.object({ mechanical: z.boolean() });
export type FactoryMechanicalRequest = z.infer<typeof FactoryMechanicalRequest>;

/** The pull request's line for a mechanical item: "Marked mechanical by @login: ...". */
export function mechanicalLine(mark: FactoryMechanical): string {
  const who =
    mark.by === "label"
      ? `with the \`${MECHANICAL_LABEL}\` label`
      : mark.login
        ? `by @${mark.login}`
        : "by a person in CodeFactory";
  return `Marked mechanical ${who}: built without an interview.`;
}

/**
 * Where an item's Clarify step stands, for the gate rail: Skipped for a mechanical feature and for
 * a feature analyzed without an interview (before Clarify existed), its interview's state and
 * line otherwise, null when there is nothing to say yet.
 */
export function clarifyStanding(item: {
  mechanical?: FactoryMechanical | null;
  interview?: Interview | null;
  investigation?: { outcome: string } | null;
}): ClarifyStanding | null {
  if (isMechanical(item)) return { state: "skipped", detail: "Mechanical: no interview" };
  const iv = item.interview;
  if (!iv) {
    const built = item.investigation?.outcome === "implement";
    return built ? { state: "skipped", detail: "No interview" } : null;
  }
  const counts = interviewCounts(iv);
  const held = iv.state === "open";
  const state = held ? "waiting" : counts.assumed > 0 ? "assumed" : "passed";
  return { state, detail: interviewLine(counts, held) };
}
