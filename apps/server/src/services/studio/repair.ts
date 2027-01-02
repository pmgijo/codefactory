import { ZodError, type z } from "zod";
import { isBusyError } from "../../replace-file";

/**
 * A record that one over-long model line or one malformed item would otherwise throw away whole.
 * Studio's records hold what agents wrote, and a model sometimes writes a note longer than its
 * limit or a list longer than allowed. Before a record is given up on, it is repaired from the
 * validation's own report: text too long is cut to its limit, a list too long is cut to its
 * length, and any other item that doesn't fit is dropped from its list. What was repaired is
 * counted, so the person can be told in one plain line.
 */

type Issue = z.core.$ZodIssue;
type Obj = Record<string | number, unknown>;

/** The value at `path` in `root`, and its parent, or null when the path doesn't lead anywhere. */
function at(root: unknown, path: PropertyKey[]): { parent: Obj; key: PropertyKey } | null {
  if (path.length === 0) return null;
  let node: unknown = root;
  for (const k of path.slice(0, -1)) {
    if (node === null || typeof node !== "object") return null;
    node = (node as Obj)[k as string];
  }
  if (node === null || typeof node !== "object") return null;
  return { parent: node as Obj, key: path[path.length - 1] as PropertyKey };
}

/** One pass of fixes for `issues` on `value` (changed in place); how many were fixed. */
function fix(value: unknown, issues: readonly Issue[]): number {
  let fixed = 0;
  const drops: { list: unknown[]; index: number }[] = [];
  for (const issue of issues) {
    const spot = at(value, issue.path);
    if (issue.code === "too_big" && spot) {
      const v = spot.parent[spot.key as string];
      const max = Number(issue.maximum);
      if (typeof v === "string" && Number.isFinite(max)) {
        spot.parent[spot.key as string] = v.slice(0, max);
        fixed++;
        continue;
      }
      if (Array.isArray(v) && Number.isFinite(max)) {
        v.length = max;
        fixed++;
        continue;
      }
    }
    // Anything else: drop the nearest list item that holds the bad value.
    for (let i = issue.path.length - 1; i > 0; i--) {
      const index = issue.path[i];
      if (typeof index !== "number") continue;
      const list = at(value, issue.path.slice(0, i + 1));
      const items = list?.parent;
      if (Array.isArray(items)) {
        drops.push({ list: items, index });
        break;
      }
    }
  }
  // Later items first, so earlier indexes still point where they did; each item once.
  const byList = new Map<unknown[], Set<number>>();
  for (const d of drops) byList.set(d.list, (byList.get(d.list) ?? new Set()).add(d.index));
  for (const [list, indexes] of byList)
    for (const index of [...indexes].sort((a, b) => b - a))
      if (index < list.length) {
        list.splice(index, 1);
        fixed++;
      }
  return fixed;
}

/**
 * Parse `raw` with `schema`, repairing what the validation reports up to a few passes. Answers
 * the parsed value and how many fixes it took, or throws the last error when it can't be repaired.
 */
export function parseRepairing<T>(
  schema: z.ZodType<T>,
  raw: unknown,
): { value: T; repaired: number } {
  const first = schema.safeParse(raw);
  if (first.success) return { value: first.data, repaired: 0 };
  const copy = structuredClone(raw);
  let repaired = 0;
  let error = first.error;
  for (let pass = 0; pass < 5; pass++) {
    const fixed = fix(copy, error.issues);
    if (fixed === 0) break;
    repaired += fixed;
    const again = schema.safeParse(copy);
    if (again.success) return { value: again.data, repaired };
    error = again.error;
  }
  throw error;
}

/** What went wrong, in a line a person can read: never a raw validation report. */
export function plainError(error: unknown): string {
  if (isBusyError(error))
    return "Couldn't save Studio's progress: another program (often antivirus) kept the file busy. What was read is kept; Refresh carries on.";
  if (error instanceof ZodError)
    return "Some of what the agents wrote didn't fit and couldn't be repaired. What was read is kept; Refresh tries again.";
  return error instanceof Error ? error.message : String(error);
}
