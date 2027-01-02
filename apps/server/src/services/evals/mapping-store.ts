import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type ImportMappingRequest,
  MappingItem,
  type MappingOption,
  MappingSet,
  type ReviewManyMappingRequest,
  type ReviewMappingRequest,
} from "@codefactory/contracts";
import { writeFileAtomicSync } from "../../replace-file";
import { notFound } from "../errors";

/**
 * The person's feature-to-capability ground truth for a project (`evals-mapping.ts` in contracts),
 * one file per project beside the eval runs (`<evals dir>/<projectId>.mapping.json`), never in the
 * project. Drafts come in by import; the person reviews them one at a time or many at once.
 */

/** What Product Studio brings: the capabilities to pick from, and where matching put each feature. */
export interface MappingPort {
  options(projectId: string): MappingOption[];
  /** Each old feature's capability as matching left it, by feature id; null for none. */
  matched(projectId: string): Map<string, string | null>;
}

export class MappingStore {
  constructor(
    private readonly dir: string,
    private readonly now: () => Date,
    private readonly log?: (line: string) => void,
  ) {}

  read(projectId: string): MappingSet | null {
    const file = this.file(projectId);
    if (!existsSync(file)) return null;
    try {
      const parsed = MappingSet.safeParse(JSON.parse(readFileSync(file, "utf8")));
      return parsed.success ? parsed.data : null;
    } catch (error) {
      this.log?.(`evals: reading ${file}: ${String(error)}`);
      return null;
    }
  }

  /** New drafts as unreviewed items; a feature already here takes the draft and keeps its review. */
  importItems(projectId: string, req: ImportMappingRequest): number {
    const items = new Map((this.read(projectId)?.items ?? []).map((i) => [i.id, i]));
    for (const raw of req.items) {
      const before = items.get(raw.id);
      const fresh = MappingItem.parse(raw);
      items.set(
        raw.id,
        before?.review
          ? {
              ...fresh,
              review: before.review,
              truth: before.truth,
              note: before.note,
              reviewedAt: before.reviewedAt,
            }
          : fresh,
      );
    }
    this.write(projectId, {
      importedAt: this.now().toISOString(),
      items: [...items.values()].slice(0, 5_000),
    });
    return req.items.length;
  }

  review(projectId: string, req: ReviewMappingRequest): void {
    const set = this.read(projectId);
    if (!set?.items.some((i) => i.id === req.itemId))
      throw notFound("No such mapping item", "mapping_no_item");
    const at = this.now().toISOString();
    this.write(projectId, {
      ...set,
      items: set.items.map((i) =>
        i.id !== req.itemId
          ? i
          : {
              ...i,
              review: req.review,
              truth: req.review === "wrong" ? req.truth : null,
              note: req.review ? req.note : "",
              reviewedAt: req.review ? at : null,
            },
      ),
    });
  }

  /** Mark the drafts named right, all at once; the ones already reviewed keep their review. */
  confirmMany(projectId: string, req: ReviewManyMappingRequest): number {
    const set = this.read(projectId);
    if (!set) throw notFound("No mapping ground truth yet", "mapping_none");
    const ids = new Set(req.itemIds);
    const at = this.now().toISOString();
    let n = 0;
    this.write(projectId, {
      ...set,
      items: set.items.map((i) => {
        if (!ids.has(i.id) || i.review) return i;
        n += 1;
        return { ...i, review: "right", truth: null, reviewedAt: at };
      }),
    });
    return n;
  }

  private file(projectId: string): string {
    return join(this.dir, `${projectId.replace(/[^\w.-]/g, "_")}.mapping.json`);
  }

  private write(projectId: string, set: MappingSet): void {
    const file = this.file(projectId);
    mkdirSync(dirname(file), { recursive: true });
    writeFileAtomicSync(file, JSON.stringify(set));
  }
}
