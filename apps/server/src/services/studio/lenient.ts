import { z } from "zod";

/**
 * Forgiving pieces for parsing what an agent answers. A model often gives one point too many or a
 * line too long; that is no reason to throw the whole answer away. Lists are cut to their limit
 * (items that don't fit the shape are dropped) and text is cut to its length.
 */

/** Text cut to `max` characters, trimmed. */
export const text = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, max) : v), z.string());

/** Text that must say something, cut to `max` characters. */
export const someText = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, max) : v), z.string().min(1));

/** A list of at most `max` items that fit `item`; the rest are dropped. */
export function upTo<T extends z.ZodType>(item: T, max: number) {
  return z.preprocess(
    (v) => (Array.isArray(v) ? v.filter((x) => item.safeParse(x).success).slice(0, max) : []),
    z.array(item),
  );
}

/** A short reason a parse failed, for the repair prompt and the person. */
export function parseIssue(error: z.ZodError): string {
  const first = error.issues[0];
  if (!first) return "it didn't match the shape asked for";
  const where = first.path.length ? `"${first.path.join(".")}"` : "the answer";
  return `${where}: ${first.message}`.slice(0, 300);
}
