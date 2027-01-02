import { createHash } from "node:crypto";
import {
  isNonProduct,
  type StudioCapability,
  type StudioDoc,
  type StudioLegacyModule,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { searchCodeAsync, unitsOf, wordsOf } from "./code-index";
import { readInventory, writeModule } from "./legacy-files";
import { CLOSE_NEIGHBOURS, capabilityLines, matchFeatures } from "./legacy-match";
import { upTo } from "./lenient";
import { seedMap } from "./seed-map";
import type { StudioService } from "./studio-service";
import { keepTraces } from "./trace-files";

/**
 * Matching the old app to the new one, as a step of its own. Matching while either app is still
 * being read marks features "unmatched" that are only not read yet, and asks the person about
 * noise. So it starts by itself once both apps are read, and again when either is read again:
 * first every feature against the new app's capabilities, then a second look at each leftover in
 * the new app's code before giving up. Only what is still unclear reaches the person, each with
 * the agents' best guess picked in advance.
 */

type Cap = { area: string; cap: StudioCapability };

const LOOK_BATCH = 8;

const Look = z.object({
  items: upTo(
    z.object({
      n: z.coerce.number(),
      id: z.string().nullable().catch(null),
      sure: z.boolean().catch(false),
    }),
    LOOK_BATCH * 2,
  ),
});

/** A fingerprint of both reads, or null while either isn't finished. */
export function matchBasis(studio: StudioService, doc: StudioDoc): string | null {
  const id = doc.projectId;
  if (
    studio.anyRunning(id, "legacy:") ||
    studio.anyRunning(id, "codebase") ||
    studio.anyRunning(id, "area:")
  )
    return null;
  if (doc.codebase?.status !== "done" || doc.legacyScans.length === 0) return null;
  if (doc.legacyScans.some((s) => s.status === "scanning")) return null;
  const reads = doc.legacyScans
    .filter((s) => s.status === "done")
    .map((s) => `${s.module}:${s.hash ?? ""}`)
    .sort();
  if (reads.length === 0) return null;
  return createHash("sha1")
    .update(`${doc.codebase.finishedAt ?? ""}\n${reads.join("\n")}`)
    .digest("hex")
    .slice(0, 16);
}

/** Look for each leftover feature in the new app's code, and settle what the code shows. */
async function lookInCode(
  studio: StudioService,
  projectId: string,
  root: string,
  doc: StudioDoc,
  modules: StudioLegacyModule[],
  caps: Cap[],
  onBatch?: (done: number, of: number, left: number) => void,
): Promise<StudioLegacyModule[]> {
  const known = new Set(caps.map((c) => c.cap.id));
  const index = unitsOf(doc.appProfiles);
  const left = modules.flatMap((m, mi) =>
    m.features.flatMap((f, fi) =>
      f.treatment === null &&
      !(f.capabilityId && known.has(f.capabilityId)) &&
      !isNonProduct(m.module, f)
        ? [{ mi, fi, f }]
        : [],
    ),
  );
  // Every leftover gets its look; the first ones go in as before, so their answers are reused.
  if (left.length === 0 || caps.length === 0) return modules;
  const out = modules.map((m) => ({ ...m, features: [...m.features] }));
  const groups: (typeof left)[] = [];
  for (let i = 0; i < left.length; i += LOOK_BATCH) groups.push(left.slice(i, i + LOOK_BATCH));
  let batches = 0;
  onBatch?.(0, groups.length, left.length);
  await eachLimited(groups, 3, async (group) => {
    // The search reads a few files at a time, so the server keeps answering while it runs; what
    // it finds, and so the prompt, is the same as before.
    const hits: Awaited<ReturnType<typeof searchCodeAsync>>[] = [];
    for (const { f } of group)
      hits.push(
        (await searchCodeAsync(root, index, wordsOf(`${f.name} ${f.summary}`, 8))).slice(0, 4),
      );
    const asked = await askJson(
      studio,
      projectId,
      "studio.legacy.look",
      "You find where a feature of an old app lives in its new app. Answer with one JSON object and nothing else.",
      [
        "Each feature below of the old app matched no capability of the new app at first. Under each is the new app's code that a search found for it.",
        'For each, name the capability of the new app the feature is part of or supports ("id"), or null when the code shows the new app doesn\'t do it yet. Set "sure" to true only when the code shows it.',
        'Match on what the feature does (reads, checks, overwrites, reports, and which data), never on a shared name alone. Set "sure" to true when the capability is the place where the feature\'s behaviour belongs, even if it covers only part of the feature. Place it at the stage of the journey where it really runs, not a similar-sounding one, such as back-office handling placed on a pre-assessment check.',
        CLOSE_NEIGHBOURS,
        "",
        'Answer as {"items": [{"n", "id", "sure"}]}, one per feature.',
        "",
        "## Capabilities of the new app",
        ...capabilityLines(caps),
        "",
        "## Features of the old app",
        ...group.flatMap(({ f }, n) => {
          const found = hits[n] ?? [];
          return [
            `${n + 1}. ${f.name}: ${f.summary}`,
            ...(found.length > 0
              ? found.map((s) => `   ${s.at}\n${s.text.replace(/^/gm, "     ")}`)
              : ["   (the search found nothing)"]),
          ];
        }),
      ].join("\n"),
      Look,
      { reuse: true },
    );
    onBatch?.(++batches, groups.length, left.length);
    if (!asked.ok) return;
    for (const a of asked.data.items) {
      const hit = group[a.n - 1];
      const m = hit && out[hit.mi];
      const f = hit && m?.features[hit.fi];
      if (!hit || !m || !f) continue;
      const id = a.id && known.has(a.id) ? a.id : null;
      m.features[hit.fi] =
        id && a.sure
          ? { ...f, capabilityId: id, suggestedCapabilityId: null }
          : { ...f, suggestedCapabilityId: id };
    }
  });
  return out;
}

/**
 * Match the features of `modules` (all when null) to `caps`, both passes, and write the modules
 * that changed. Answers how many features are matched and how many are still unclear.
 */
export async function matchModules(
  studio: StudioService,
  projectId: string,
  modules: string[] | null,
  caps: Cap[],
  progress?: (step: string) => void,
): Promise<{ matched: number; unclear: number }> {
  const root = studio.deps.project(projectId).path;
  const inventory = readInventory(root).filter((m) => !modules || modules.includes(m.module));
  const known = new Set(caps.map((c) => c.cap.id));
  const total = inventory.reduce((n, m) => n + m.features.length, 0);
  let done = 0;
  let found = 0;
  const n = (k: number) => k.toLocaleString("en-US");
  progress?.(`Matching old features to new capabilities: 0 of ${n(total)}`);
  const first = await Promise.all(
    inventory.map(async (m) => {
      // Only product features go to the matcher: test, config and other non-product code stays
      // off every capability. The same features as always go in, so earlier answers are reused; a
      // feature the person already settled keeps its place, and a match for one they parked is
      // only a suggestion.
      const product = m.features.flatMap((f, i) => (isNonProduct(m.module, f) ? [] : [i]));
      const got = await matchFeatures(
        studio,
        projectId,
        product.map((i) => m.features[i] as (typeof m.features)[number]),
        caps,
      );
      const matchedNow = new Map(product.map((i, k) => [i, got[k]]));
      const next = {
        ...m,
        features: m.features.map((was, i) => {
          const f = matchedNow.get(i);
          if (!f)
            return was.treatment === null
              ? { ...was, capabilityId: null, suggestedCapabilityId: null }
              : was;
          if (was.treatment === null) return f;
          return was.treatment === "carry" && !was.capabilityId
            ? { ...was, suggestedCapabilityId: f.capabilityId ?? null }
            : was;
        }),
      };
      // Written as each module is matched, so what is matched so far shows while the rest runs.
      if (JSON.stringify(next) !== JSON.stringify(m)) writeModule(root, next);
      done += m.features.length;
      found += next.features.filter((f) => f.capabilityId && known.has(f.capabilityId)).length;
      progress?.(
        `Matching old features to new capabilities: ${n(done)} of ${n(total)}, ${n(found)} matched`,
      );
      return next;
    }),
  );
  const second = await lookInCode(
    studio,
    projectId,
    root,
    studio.doc(projectId),
    first,
    caps,
    (b, of, left) =>
      progress?.(
        `Looking in the new app's code for the ${n(left)} not matched yet: batch ${b} of ${of}`,
      ),
  );
  second.forEach((m, i) => {
    if (JSON.stringify(m) !== JSON.stringify(first[i])) writeModule(root, m);
  });
  const open = second.flatMap((m) => m.features).filter((f) => f.treatment === null);
  const matched = open.filter((f) => f.capabilityId && known.has(f.capabilityId)).length;
  return { matched, unclear: open.length - matched };
}

export class StudioLegacyMatching {
  constructor(private readonly studio: StudioService) {}

  /** Start matching when both apps are read and nothing has matched these reads yet. */
  maybeStart(projectId: string, doc: StudioDoc): void {
    if (!doc.sources.some((s) => s.kind === "legacy")) return;
    const basis = matchBasis(this.studio, doc);
    if (!basis || this.studio.isRunning(projectId, "match")) return;
    // Matched these reads already; one left "matching" by a restart runs again.
    if (doc.legacyMatch?.basis === basis && doc.legacyMatch.status !== "matching") return;
    const at = this.studio.now().toISOString();
    const set = (m: Partial<NonNullable<StudioDoc["legacyMatch"]>>) =>
      this.studio.update(projectId, (d) => ({
        ...d,
        legacyMatch: {
          status: "matching",
          basis,
          step: null,
          matched: 0,
          unclear: 0,
          error: null,
          at,
          ...d.legacyMatch,
          ...m,
        },
      }));
    set({
      status: "matching",
      basis,
      step: "Matching each feature of the old app",
      error: null,
      at,
    });
    this.studio.runInBackground(projectId, "match", async () => {
      try {
        // What the code already does goes on the map first, so there is something to match to.
        if ((doc.codebase?.asIs.length ?? 0) > 0)
          this.studio.update(projectId, (d) => ({ ...d, domains: seedMap(d) }));
        const now = this.studio.doc(projectId);
        const caps = now.domains.flatMap((d) =>
          d.capabilities.map((cap) => ({ area: d.name, cap })),
        );
        const counts = await matchModules(this.studio, projectId, null, caps, (step) =>
          set({ step, at: this.studio.now().toISOString() }),
        );
        set({ status: "done", step: null, ...counts, at: this.studio.now().toISOString() });
        keepTraces(this.studio, projectId);
        // Then what each app does is tagged with its product and journey, for the focus.
        setImmediate(() => this.studio.scope.maybeStart(projectId, this.studio.doc(projectId)));
      } catch (error) {
        set({ status: "failed", step: null, error: String(error) });
      }
    });
  }
}
