import {
  currentPart,
  type FactoryItem,
  type FactoryTuning,
  type MergeCheck,
} from "@codefactory/contracts";
import { errorMessage } from "../errors";
import type { FactoryContext } from "./context";
import type { FactoryPr } from "./github-port";
import { type ChangeSize, isUncountedFile, overSizeLimit, sizeLimitText } from "./size";

/**
 * Each part of a planned feature is held to the size limit (§10.1 Parts): its own change is what
 * the branch gained from the head the part started at to the head it pushed (one GitHub compare
 * per head, kept here). Files the default branch brought in through an update since are left out.
 * The whole pull request is still held to the limit times the parts built so far, as a backstop
 * (`sizeTuning`). The first part has no starting head: the whole-PR check is its own.
 */

/** Part sizes read, by item and `<base>...<head>` (a commit's change never changes). */
const sizes = new Map<string, ChangeSize>();
const KEPT = 64;

async function partSize(
  ctx: FactoryContext,
  item: FactoryItem,
  base: string,
  head: string,
): Promise<ChangeSize> {
  const key = `${item.id}:${base}...${head}`;
  const kept = sizes.get(key);
  if (kept) return kept;
  const { files, fromDefault } = await ctx.github.compareLines(item.projectId, base, head);
  const theirs = new Set(fromDefault);
  let lines = 0;
  let counted = 0;
  for (const f of files) {
    if (theirs.has(f.path)) continue;
    if (isUncountedFile(f.path) && (!f.previousPath || isUncountedFile(f.previousPath))) continue;
    lines += f.lines;
    counted += 1;
  }
  const size = { lines, files: counted, uncounted: files.length - counted };
  sizes.set(key, size);
  while (sizes.size > KEPT) {
    const oldest = sizes.keys().next().value;
    if (oldest === undefined) break;
    sizes.delete(oldest);
  }
  return size;
}

/**
 * The merge checks with the `size` check failed when the part being reviewed is over the limit by
 * itself; unchanged otherwise (and when the compare can't be read, the whole-PR check stands).
 */
export async function withPartSize(
  ctx: FactoryContext,
  item: FactoryItem,
  pr: FactoryPr,
  tuning: Pick<FactoryTuning, "maxChangedLines" | "maxChangedFiles">,
  checks: MergeCheck[],
): Promise<MergeCheck[]> {
  const part = currentPart(item.plan);
  const head = pr.headSha;
  if (item.plan?.phase !== "building" || !part?.baseHead || !head || item.largeChange)
    return checks;
  if (checks.some((c) => c.name === "size" && c.state === "fail")) return checks;
  let size: ChangeSize;
  try {
    size = await partSize(ctx, item, part.baseHead, head);
  } catch (error) {
    ctx.log?.(`factory: ${item.id}: ${part.id}'s size: ${errorMessage(error)}`);
    return checks;
  }
  if (!overSizeLimit(size, tuning)) return checks;
  const detail = `${part.id} alone: ${size.lines.toLocaleString("en")} lines in ${size.files} files since ${part.baseHead.slice(0, 7)}, over the limit of ${sizeLimitText(tuning)} per part`;
  return checks.map((c) =>
    c.name === "size" ? { ...c, state: "fail" as const, detail, escalate: false } : c,
  );
}
