import type { StudioLegacyModule, StudioScope } from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { readInventory } from "./legacy-files";
import { text, upTo } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * Places each old feature in a business area, such as "Pricing" or "Settlement", for the old app's
 * map: a light pass after tagging, over the features' saved summaries, that fills only what has no
 * area yet. Tags, matches and reads stay as they are; a feature tagged before areas existed gets
 * its area here and nothing else.
 */

const BATCH = 80;
const SYSTEM =
  "You sort the features of a business application into the parts of the business they serve. Answer only with JSON.";
const Areas = z.object({
  items: upTo(z.object({ n: z.coerce.number(), area: text(80).catch("") }), BATCH * 2),
});

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Old features that are tagged and have no area yet. */
export function needsArea(inventory: StudioLegacyModule[]) {
  return inventory.flatMap((m) =>
    m.features
      .filter((f) => f.treatment !== "retire" && f.scope && f.scope.area === undefined)
      .map((f) => ({ m, f })),
  );
}

export async function placeAreas(
  studio: StudioService,
  projectId: string,
  root: string,
  save: (scopeOf: (key: string, was: StudioScope | null) => StudioScope | undefined) => void,
  progress: (step: string | null) => void,
): Promise<void> {
  const inventory = readInventory(root);
  const todo = needsArea(inventory);
  if (todo.length === 0) return;
  // Names already in use, the new app's areas, and those found in this pass: reused where they fit.
  const found = new Map<string, string>();
  const seed = [
    ...inventory.flatMap((m) => m.features.map((f) => f.scope?.area ?? "")),
    ...studio.doc(projectId).domains.map((d) => d.name),
  ];
  const names = () =>
    [...new Set([...seed, ...found.values()].map((n) => n.trim()).filter(Boolean))].slice(0, 60);
  const batches: (typeof todo)[] = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  let done = 0;
  const ask = async (batch: typeof todo) => {
    const known = names();
    const asked = await askJson(
      studio,
      projectId,
      "studio.scope.area",
      SYSTEM,
      [
        "Put each feature below in one business area: a part of the business people would name, such as Applications, Pricing, Credit decisioning, Valuations, Documents, Settlement or Customer servicing. Not a code folder, a product or a technology.",
        "Use short names in Title Case, the same name for features that belong together, so the whole application comes to about 6 to 20 areas. Leave the area empty when the text doesn't tell.",
        known.length > 0 ? `Reuse these names where they fit: ${known.join(", ")}.` : "",
        "",
        'Answer as {"items": [{"n", "area"}]}, one per feature.',
        "",
        ...batch.map(
          ({ m, f }, i) =>
            `${i + 1}. [${m.module}] ${f.name}${f.summary ? `: ${cut(f.summary, 160)}` : ""}`,
        ),
      ]
        .filter((l, i, all) => l !== "" || all[i - 1] !== "")
        .join("\n"),
      Areas,
      { reuse: true },
    );
    // A failed batch stays without an area, to be placed another time.
    if (!asked.ok) return;
    const got = new Map(asked.data.items.map((t) => [t.n, t.area.trim()]));
    const mine = new Map<string, string>();
    batch.forEach(({ f }, i) => {
      mine.set(`f:${f.id}`, got.get(i + 1) ?? "");
    });
    for (const [k, v] of mine) found.set(k, v);
    // Saved as each batch comes back, so a restart carries on where this one stopped.
    save((key, was) => (was && mine.has(key) ? { ...was, area: mine.get(key) ?? "" } : undefined));
    done += batch.length;
    progress(`Placing old features in business areas: ${done} of ${todo.length}`);
  };
  progress(`Placing old features in business areas: 0 of ${todo.length}`);
  try {
    // The first batch alone, so the rest reuse its names.
    const [first, ...rest] = batches;
    if (first) await ask(first);
    await eachLimited(rest, 3, ask);
  } finally {
    progress(null);
  }
}
