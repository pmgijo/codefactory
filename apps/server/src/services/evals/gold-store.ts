import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type DraftGoldRequest,
  type GoldCandidate,
  type GoldItem,
  GoldItem as GoldItemSchema,
  GoldSet,
  type GoldVerdict,
  goldItemId,
  type ImportGoldRequest,
  type ReviewGoldRequest,
  SOURCE_VERSION,
} from "@codefactory/contracts";
import { writeFileAtomicSync } from "../../replace-file";
import { conflict, notFound } from "../errors";

/**
 * The person's ground truth for a project (`evals-gold.ts` in contracts): drafted by an agent in
 * the background, reviewed by them item by item, kept in Code Factory's home beside the eval
 * runs, never in the project.
 */

/** What Product Studio (or another part) brings to a ground truth. */
export interface GoldPort {
  /** The capabilities to pick from, with the suggested mix marked. */
  candidates(projectId: string): GoldCandidate[];
  /** Drafted items for the capabilities, telling where it is in words. */
  draft(
    projectId: string,
    capabilityIds: string[],
    progress: (step: string) => void,
  ): Promise<GoldItem[]>;
  /** What the latest compare says of each item; null where it said nothing. */
  answers(projectId: string, items: GoldItem[]): Map<string, GoldVerdict | null>;
}

export class GoldStore {
  private readonly drafting = new Set<string>();

  constructor(
    private readonly dir: string,
    private readonly port: GoldPort | undefined,
    private readonly commit: () => Promise<string | null>,
    private readonly now: () => Date,
    private readonly log?: (line: string) => void,
  ) {}

  candidates(projectId: string): GoldCandidate[] {
    try {
      return this.port?.candidates(projectId) ?? [];
    } catch (error) {
      this.log?.(`evals: ground truth candidates of ${projectId}: ${String(error)}`);
      return [];
    }
  }

  answers(projectId: string, items: GoldItem[]): Map<string, GoldVerdict | null> {
    return this.port?.answers(projectId, items) ?? new Map();
  }

  /** The saved set; one left drafting by a restart reads as stopped. */
  read(projectId: string): GoldSet | null {
    const file = this.file(projectId);
    if (!existsSync(file)) return null;
    try {
      const parsed = GoldSet.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (!parsed.success) return null;
      const set = parsed.data;
      return set.status === "drafting" && !this.drafting.has(projectId)
        ? { ...set, status: "failed", step: "", error: "Stopped before it finished" }
        : set;
    } catch (error) {
      this.log?.(`evals: reading ${file}: ${String(error)}`);
      return null;
    }
  }

  /** Start a draft in the background; 409 while one runs. Reviews of the same rules are kept. */
  draft(projectId: string, req: DraftGoldRequest): void {
    const port = this.port;
    if (!port) throw conflict("Ground truth needs Product Studio", "gold_unavailable");
    if (this.drafting.has(projectId))
      throw conflict("A ground truth is already being drafted", "gold_drafting");
    const was = this.read(projectId);
    this.drafting.add(projectId);
    this.write(projectId, {
      capabilityIds: req.capabilityIds,
      status: "drafting",
      step: "Starting",
      error: null,
      draftedAt: was?.draftedAt ?? null,
      version: SOURCE_VERSION,
      commit: was?.commit ?? null,
      items: was?.items ?? [],
    });
    const change = (f: (s: GoldSet) => GoldSet) => {
      const s = this.read(projectId);
      if (s) this.write(projectId, f(s));
    };
    void (async () => {
      const commit = await this.commit();
      const items = await port.draft(projectId, req.capabilityIds, (step) =>
        change((s) => ({ ...s, step: step.slice(0, 300) })),
      );
      const reviewed = new Map((was?.items ?? []).filter((i) => i.review).map((i) => [i.id, i]));
      change((s) => ({
        ...s,
        status: "ready",
        step: "",
        draftedAt: this.now().toISOString(),
        commit,
        items: items.map((i) => {
          const r = reviewed.get(i.id);
          return r
            ? {
                ...i,
                review: r.review,
                truth: r.truth,
                truthOldAt: r.truthOldAt,
                truthNewAt: r.truthNewAt,
                note: r.note,
                reviewedAt: r.reviewedAt,
              }
            : i;
        }),
      }));
    })()
      .catch((error) =>
        change((s) => ({ ...s, status: "failed", step: "", error: String(error).slice(0, 1_000) })),
      )
      .finally(() => this.drafting.delete(projectId));
  }

  /**
   * Load drafts an agent made elsewhere as unreviewed items, beside the ones already here: an item
   * of the same id takes the new draft and keeps the person's review. 409 while a draft runs.
   */
  importItems(projectId: string, req: ImportGoldRequest): number {
    if (this.drafting.has(projectId))
      throw conflict("A ground truth is being drafted", "gold_drafting");
    const was = this.read(projectId);
    const items = new Map((was?.items ?? []).map((i) => [i.id, i]));
    for (const raw of req.items) {
      const id = raw.id ?? goldItemId(raw);
      const before = items.get(id);
      const fresh = GoldItemSchema.parse({ ...raw, id });
      items.set(
        id,
        before?.review
          ? {
              ...fresh,
              review: before.review,
              truth: before.truth,
              truthOldAt: before.truthOldAt,
              truthNewAt: before.truthNewAt,
              note: before.note,
              reviewedAt: before.reviewedAt,
            }
          : fresh,
      );
    }
    const all = [...items.values()].slice(0, 500);
    this.write(projectId, {
      capabilityIds: [
        ...new Set([...(was?.capabilityIds ?? []), ...all.map((i) => i.capabilityId)]),
      ].slice(0, 10),
      status: "ready",
      step: "",
      error: null,
      draftedAt: this.now().toISOString(),
      version: SOURCE_VERSION,
      commit: was?.commit ?? null,
      items: all,
    });
    return req.items.length;
  }

  review(projectId: string, req: ReviewGoldRequest): void {
    const set = this.read(projectId);
    if (!set?.items.some((i) => i.id === req.itemId))
      throw notFound("No such ground truth item", "gold_no_item");
    this.write(projectId, {
      ...set,
      items: set.items.map((i) =>
        i.id !== req.itemId
          ? i
          : {
              ...i,
              review: req.review,
              truth: req.review === "wrong" ? req.truth : null,
              truthOldAt: req.review === "wrong" ? req.truthOldAt : null,
              truthNewAt: req.review === "wrong" ? req.truthNewAt : null,
              note: req.review ? req.note : "",
              reviewedAt: req.review ? this.now().toISOString() : null,
            },
      ),
    });
  }

  private file(projectId: string): string {
    return join(this.dir, `${projectId.replace(/[^\w.-]/g, "_")}.gold.json`);
  }

  private write(projectId: string, set: GoldSet): void {
    const file = this.file(projectId);
    mkdirSync(dirname(file), { recursive: true });
    writeFileAtomicSync(file, JSON.stringify(set));
  }
}
