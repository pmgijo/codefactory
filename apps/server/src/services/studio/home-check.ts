import {
  featureInFocus,
  focusKey,
  type StudioDoc,
  type StudioLegacyFeature,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { readInventory, writeModule } from "./legacy-files";
import { upTo } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * The agents' home check: for each old feature matching left without a home (or parked as not in
 * the new app yet), first whether it serves the project's focus, then where the new app already
 * does it, judged by meaning (old apps name things with acronyms) against the new app's
 * capabilities from its saved read, with the new app's files as proof. Nothing is read again and
 * nothing is settled for the person: a home becomes the row's best guess, "outside this focus"
 * sets it aside while that focus holds, and the person confirms. A job of its own, so the reads'
 * prompts and saved answers are untouched.
 */

const BATCH = 12;
const LANES = 3;
const FLUSH = 200;

const Answer = z.object({
  items: upTo(
    z.object({
      n: z.coerce.number(),
      fit: z.enum(["in", "out"]).catch("in"),
      id: z.string().nullable().catch(null),
      files: upTo(z.string().max(400), 6).catch([]),
      reason: z.string().max(300).catch(""),
    }),
    BATCH * 2,
  ),
});

type Hit = { module: string; f: StudioLegacyFeature };

const SYSTEM =
  "You place the features of an old app in its new app, for a project with a stated focus. Answer with one JSON object and nothing else.";

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Old features without a home: none on the map yet, or parked as not in the new app yet. */
export function homeless(
  doc: StudioDoc,
  inventory: { module: string; features: StudioLegacyFeature[] }[],
): Hit[] {
  const onMap = new Set(doc.domains.flatMap((d) => d.capabilities.map((c) => c.id)));
  return inventory.flatMap((m) =>
    m.features
      .filter(
        (f) =>
          (f.treatment === null && !(f.capabilityId && onMap.has(f.capabilityId))) ||
          (f.treatment === "carry" && !f.capabilityId),
      )
      .map((f) => ({ module: m.module, f })),
  );
}

export class StudioHomeChecker {
  constructor(private readonly studio: StudioService) {}

  private basis(doc: StudioDoc): string {
    return `${doc.legacyMatch?.basis ?? ""}:${focusKey(doc.focus)}`;
  }

  /** Run by itself once matching is done, for each new match or focus. */
  maybeStart(projectId: string, doc: StudioDoc): void {
    if (!doc.sources.some((s) => s.kind === "legacy")) return;
    if (doc.legacyMatch?.status !== "done" || doc.codebase?.status !== "done") return;
    if (this.studio.isRunning(projectId, "home-check")) return;
    const basis = this.basis(doc);
    if (doc.homeCheck?.basis === basis && doc.homeCheck.status !== "checking") return;
    this.start(projectId, [], basis);
  }

  /** Run now on some features, or all that need it; answers at once, the work goes on. */
  run(projectId: string, featureIds: string[]): void {
    if (this.studio.isRunning(projectId, "home-check")) return;
    this.start(projectId, featureIds, this.basis(this.studio.doc(projectId)));
  }

  private set(projectId: string, fields: Partial<NonNullable<StudioDoc["homeCheck"]>>) {
    const at = this.studio.now().toISOString();
    this.studio.update(projectId, (d) => ({
      ...d,
      homeCheck: {
        status: "checking",
        basis: "",
        step: null,
        done: 0,
        total: 0,
        outside: 0,
        placed: 0,
        missing: 0,
        error: null,
        ...d.homeCheck,
        ...fields,
        at,
      },
    }));
  }

  private start(projectId: string, featureIds: string[], basis: string) {
    const root = this.studio.deps.project(projectId).path;
    const doc = this.studio.doc(projectId);
    const fk = focusKey(doc.focus);
    const asked = new Set(featureIds);
    const todo = homeless(doc, readInventory(root)).filter(({ f }) =>
      asked.size > 0
        ? asked.has(f.id)
        : // Tagged outside the focus already needs no check; one checked under this focus is done.
          featureInFocus(f, doc.focus) && f.homeCheck?.focusKey !== fk,
    );
    // Marked running before anything is saved, so a view built meanwhile never starts it twice.
    this.studio.runInBackground(projectId, "home-check", async () => {
      this.set(projectId, {
        status: "checking",
        basis,
        step: "Starting",
        done: 0,
        total: todo.length,
        outside: 0,
        placed: 0,
        missing: 0,
        error: null,
      });
      // The page answers first; the work goes on after.
      await new Promise<void>((resolve) => setImmediate(resolve));
      try {
        await this.check(projectId, root, todo);
        const now = this.studio.doc(projectId).homeCheck;
        this.set(projectId, {
          status: "done",
          step: null,
          done: now?.total ?? todo.length,
        });
      } catch (error) {
        this.set(projectId, { status: "failed", step: null, error: String(error) });
      }
    });
  }

  private async check(projectId: string, root: string, todo: Hit[]) {
    const doc = this.studio.doc(projectId);
    const fk = focusKey(doc.focus);
    const files = new Map(
      (doc.codebase?.asIs ?? []).flatMap((a) =>
        a.capabilities.map((c) => [key(c.name), c.at.slice(0, 3)] as const),
      ),
    );
    const caps = doc.domains.flatMap((d) =>
      d.capabilities.map((c) => ({
        id: c.id,
        line: `[${c.id}] ${d.name} › ${c.name}: ${c.summary.slice(0, 160)}${files.get(key(c.name))?.length ? ` (files: ${files.get(key(c.name))?.join(", ")})` : ""}`,
      })),
    );
    const known = new Set(caps.map((c) => c.id));
    const focus = doc.focus;
    const focusLine = focus
      ? `${focus.label || focus.products.join(", ")}${focus.journeys.length ? ` (journeys: ${focus.journeys.join(", ")})` : ""}`
      : "the whole product";
    const groups: Hit[][] = [];
    for (let i = 0; i < todo.length; i += BATCH) groups.push(todo.slice(i, i + BATCH));
    let done = 0;
    const tally = { outside: 0, placed: 0, missing: 0 };
    // Findings are written a few hundred at a time: each write makes the page fetch the old app's
    // features again, which is large.
    const pending = new Map<string, NonNullable<StudioLegacyFeature["homeCheck"]>>();
    const flush = () => {
      this.save(root, pending);
      pending.clear();
    };
    await eachLimited(groups, LANES, async (group) => {
      // The server stays free to answer between batches, even when every answer is already saved.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const prompt = [
        `The new app is being built for this focus: ${focusLine}. It doesn't need what only serves other products or journeys.`,
        "",
        "For each feature of the old app below:",
        `1. "fit": "in" when it serves the focus (shared things such as signing in, customer details or documents serve every product), "out" when it only serves other products or journeys.`,
        `2. When it fits: "id", the capability of the new app below that does the same job, judged by what it does, not by its words. Old apps name things with short forms: work out what one stands for from the feature's own text (a net income calculator, for one, is part of serviceability). null when the new app doesn't do it yet.`,
        `3. "files": up to 3 of the new app's files that show it, from the capability's files; empty when none.`,
        `4. "reason": one short line on why.`,
        "",
        'Answer as {"items": [{"n", "fit", "id", "files", "reason"}]}, one per feature.',
        "",
        "## Capabilities of the new app (from its saved read)",
        ...caps.map((c) => c.line),
        "",
        "## Features of the old app",
        ...group.flatMap(({ module, f }, n) => {
          return [
            `${n + 1}. ${f.name} (${module}): ${f.summary}`,
            ...f.rules.slice(0, 3).map((r) => `   Rule: ${r.statement}`),
            ...f.code.slice(0, 2).map((c) => `   Old code: ${c.path}`),
          ];
        }),
      ].join("\n");
      const asked = await askJson(
        this.studio,
        projectId,
        "studio.legacy.home",
        SYSTEM,
        prompt,
        Answer,
        {
          reuse: true,
        },
      );
      done += group.length;
      if (asked.ok) {
        const at = this.studio.now().toISOString();
        const found = new Map<string, NonNullable<StudioLegacyFeature["homeCheck"]>>();
        for (const a of asked.data.items) {
          const hit = group[a.n - 1];
          if (!hit) continue;
          const id = a.fit === "in" && a.id && known.has(a.id) ? a.id : null;
          found.set(hit.f.id, {
            fit: a.fit,
            focusKey: fk,
            capabilityId: id,
            files: a.files.slice(0, 3),
            reason: a.reason,
            keep: false,
            at,
          });
          if (a.fit === "out") tally.outside++;
          else if (id) tally.placed++;
          else tally.missing++;
        }
        for (const [id, h] of found) pending.set(id, h);
        if (pending.size >= FLUSH) flush();
      }
      this.set(projectId, {
        done,
        ...tally,
        step: `Placing old features: ${done.toLocaleString()} of ${todo.length.toLocaleString()} checked, ${tally.placed.toLocaleString()} found in the new app, ${tally.outside.toLocaleString()} outside the focus`,
      });
    });
    flush();
  }

  /** Write the check's findings: a home becomes the best guess; nothing is confirmed. */
  private save(root: string, found: Map<string, NonNullable<StudioLegacyFeature["homeCheck"]>>) {
    if (found.size === 0) return;
    for (const m of readInventory(root)) {
      if (!m.features.some((f) => found.has(f.id))) continue;
      writeModule(root, {
        ...m,
        features: m.features.map((f) => {
          const h = found.get(f.id);
          if (!h) return f;
          return h.fit === "in"
            ? { ...f, homeCheck: h, suggestedCapabilityId: h.capabilityId }
            : { ...f, homeCheck: h };
        }),
      });
    }
  }

  /** Bring features set aside as outside the focus back in. */
  keep(projectId: string, featureIds: string[]): void {
    const root = this.studio.deps.project(projectId).path;
    const asked = new Set(featureIds);
    for (const m of readInventory(root)) {
      if (!m.features.some((f) => asked.has(f.id) && f.homeCheck)) continue;
      writeModule(root, {
        ...m,
        features: m.features.map((f) =>
          asked.has(f.id) && f.homeCheck ? { ...f, homeCheck: { ...f.homeCheck, keep: true } } : f,
        ),
      });
    }
  }
}
