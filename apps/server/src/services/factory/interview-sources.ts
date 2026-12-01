import type { FactoryItem, InterviewSource, Session } from "@codefactory/contracts";
import { errorMessage } from "../errors";
import { type FactoryContext, visionOf } from "./context";

/**
 * The sources an interview cites (§10.1 Clarify) are checked to exist, by code: a context
 * document's slug, a ground-truth document's slug, a heading of the vision, a file in the
 * builder's worktree (asked of its runner, so a runner on another machine works too), or an earlier
 * item's answered question. Whether a source supports the answer is the analyst's judgement.
 */

/** Ground-truth documents live in the context library under this prefix. */
export const GROUND_TRUTH_PREFIX = "ground-truth/";

const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The vision's headings, normalized. */
function visionHeadings(ctx: FactoryContext, projectId: string): Set<string> {
  const { text } = visionOf(ctx.projects.get(projectId));
  const found = new Set<string>();
  for (const line of text.split("\n")) {
    const m = heading.exec(line);
    if (m?.[1]) found.add(norm(m[1]));
  }
  return found;
}

/** A repository-relative path that stays inside the worktree; null when it doesn't. */
function relativePath(path: string): string | null {
  const p = path.replace(/\\/g, "/").replace(/^\.\//, "");
  if (p.startsWith("/") || /^[a-z]:/i.test(p)) return null;
  if (p.split("/").some((part) => part === "..")) return null;
  return p;
}

async function fileExists(ctx: FactoryContext, builder: Session, path: string): Promise<boolean> {
  const root = builder.worktreePath ?? builder.cwd;
  const stat = await ctx.runnerOf(builder.id).request({ name: "fs.stat", root, path }, 15_000);
  return stat.exists;
}

/**
 * What is wrong with the cited sources, one line each (empty when all exist). `builder` is the
 * analyst's session, whose worktree a `file` source is read in.
 */
export async function checkSources(
  ctx: FactoryContext,
  item: FactoryItem,
  builder: Session,
  sources: readonly InterviewSource[],
): Promise<string[]> {
  const problems: string[] = [];
  let slugs: Set<string> | null = null;
  let headings: Set<string> | null = null;
  const seen = new Set<string>();
  for (const source of sources) {
    const key = JSON.stringify(source);
    if (seen.has(key)) continue;
    seen.add(key);
    switch (source.kind) {
      case "context":
      case "ground_truth": {
        slugs ??= new Set(ctx.contextSlugs?.(item.projectId) ?? []);
        const isTruth = source.kind === "ground_truth";
        const ok =
          slugs.has(source.slug) && (!isTruth || source.slug.startsWith(GROUND_TRUTH_PREFIX));
        if (!ok) {
          problems.push(
            isTruth
              ? `No ground-truth document \`${source.slug}\` in the context library.`
              : `No context document \`${source.slug}\` in the project's context library.`,
          );
        }
        break;
      }
      case "vision":
        headings ??= visionHeadings(ctx, item.projectId);
        if (!headings.has(norm(source.section))) {
          problems.push(`The vision has no section \`${source.section}\`.`);
        }
        break;
      case "file": {
        const path = relativePath(source.path);
        if (!path) {
          problems.push(`\`${source.path}\` isn't a path inside the repository.`);
          break;
        }
        try {
          if (!(await fileExists(ctx, builder, path))) {
            problems.push(`No file \`${path}\` in your worktree.`);
          }
        } catch (error) {
          problems.push(`Couldn't check \`${path}\` (${errorMessage(error)}): cite it again.`);
        }
        break;
      }
      case "answer": {
        const other = ctx.store.item(source.itemId);
        const q = other?.interview?.questions.find((x) => x.id === source.questionId);
        const answered = q?.answer && q.answer.by !== "assumption";
        if (!other || other.projectId !== item.projectId || !answered) {
          problems.push(
            `No answered question \`${source.questionId}\` on item \`${source.itemId}\` in this project.`,
          );
        }
        break;
      }
      case "none":
        break;
    }
  }
  return problems;
}
