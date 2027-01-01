import type { StudioCapability, StudioLegacyFeature } from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import type { LegacyAnswer } from "./legacy-scan";
import { upTo } from "./lenient";
import type { StudioService } from "./studio-service";

/**
 * Which capability of the new app each feature of the old app belongs to. Asked apart from
 * reading the code, so the reading can be reused as the map grows.
 */

const BATCH = 120;
const Answer = z.object({
  items: upTo(z.object({ n: z.coerce.number(), id: z.string().nullable().catch(null) }), BATCH * 2),
});

type Feature = Pick<StudioLegacyFeature, "name" | "summary"> & { capabilityId: string | null };

/**
 * The new app's capabilities, grouped by area, each with the names of one or two others of its
 * area, so the model can tell near neighbours apart.
 */
export function capabilityLines(capabilities: { area: string; cap: StudioCapability }[]): string[] {
  const areas = [...new Set(capabilities.map((c) => c.area))];
  return areas.flatMap((area) => {
    const mine = capabilities.filter((c) => c.area === area);
    return [
      `### ${area}`,
      ...mine.map((c, i) => {
        const near = [mine[i - 1], mine[i + 1]].flatMap((o) => (o ? [o.cap.name] : []));
        return `[${c.cap.id}] ${area} › ${c.cap.name}: ${c.cap.summary}${near.length ? ` (beside it: ${near.join("; ")})` : ""}`;
      }),
    ];
  });
}

/** When two capabilities are close, how to choose. */
export const CLOSE_NEIGHBOURS =
  'When two capabilities are close, choose the one whose name describes the feature\'s verb and data (for example "validate applications before offer" against "run pre-assessment validation").';

export async function matchFeatures<T extends Feature>(
  studio: StudioService,
  projectId: string,
  features: T[],
  capabilities: { area: string; cap: StudioCapability }[],
): Promise<T[]> {
  const known = new Set(capabilities.map((c) => c.cap.id));
  const out = [...features];
  const todo = out.flatMap((f, i) => (f.capabilityId && known.has(f.capabilityId) ? [] : [i]));
  if (todo.length === 0 || capabilities.length === 0) return out;
  const groups: number[][] = [];
  for (let i = 0; i < todo.length; i += BATCH) groups.push(todo.slice(i, i + BATCH));
  await eachLimited(groups, 3, async (group) => {
    const asked = await askJson(
      studio,
      projectId,
      "studio.legacy.match",
      "You match what an old version of a product did to what its new version has. Answer with one JSON object and nothing else.",
      [
        "For each feature of the old version, name the capability of the new one that the feature is part of or supports, supporting pieces included: data mapping, lookups, request building, validation helpers, persistence and the configuration of a capability's data. Pick the capability whose stage of the journey the feature runs in.",
        "Answer null only for developer scripts and test data tools, the client application's own chrome (launching it, checking its version, window state), and features the new app clearly lacks.",
        CLOSE_NEIGHBOURS,
        "",
        'Answer as {"items": [{"n", "id"}]}, one per feature.',
        "",
        "## Capabilities of the new app",
        ...capabilityLines(capabilities),
        "",
        "## Features of the old version",
        ...group.map((i, n) => `${n + 1}. ${out[i]?.name}: ${out[i]?.summary}`),
      ].join("\n"),
      Answer,
      { reuse: true },
    );
    if (!asked.ok) return;
    for (const m of asked.data.items) {
      const i = group[m.n - 1];
      const f = i === undefined ? undefined : out[i];
      if (i !== undefined && f && m.id && known.has(m.id)) out[i] = { ...f, capabilityId: m.id };
    }
  });
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const joinBy = <T>(a: T[], b: T[], key: (x: T) => string): T[] => {
  const seen = new Set(a.map(key));
  return [...a, ...b.filter((x) => !seen.has(key(x)))];
};

/** One module's answers, a piece of its code each, as one: a feature or call named twice is one. */
export function joinAnswers(answers: LegacyAnswer[]): LegacyAnswer {
  const features = new Map<string, LegacyAnswer["features"][number]>();
  const contracts = new Map<string, LegacyAnswer["contracts"][number]>();
  for (const a of answers) {
    for (const f of a.features) {
      const was = features.get(norm(f.name));
      features.set(
        norm(f.name),
        was
          ? {
              ...was,
              summary: was.summary || f.summary,
              code: joinBy(was.code, f.code, (c) => `${c?.path}:${c?.line}`).slice(0, 20),
              rules: joinBy(was.rules, f.rules, (r) => norm(r.statement)).slice(0, 200),
              calls: joinBy(was.calls, f.calls, norm).slice(0, 40),
              steps: joinBy(was.steps, f.steps, norm).slice(0, 20),
            }
          : f,
      );
    }
    for (const c of a.contracts) {
      const was = contracts.get(norm(c.name));
      contracts.set(
        norm(c.name),
        was
          ? {
              ...was,
              target: was.target || c.target,
              system: was.system || c.system,
              fields: joinBy(was.fields, c.fields, (f) => f.name).slice(0, 80),
            }
          : c,
      );
    }
  }
  return { features: [...features.values()], contracts: [...contracts.values()] };
}
