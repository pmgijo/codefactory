import { type Settings, STUDIO_AUTO_JUDGEMENT, type StudioModelKind } from "@codefactory/contracts";
import type { ModelChoice } from "../utility";

/**
 * Which model runs each of Studio's agent calls (`studioModels` in the settings). The steps that
 * shape what gets proposed are few and use a stronger model on Auto; everything else is the bulk
 * of a run, hundreds of narrow questions, and stays on the utility model.
 */
export const JUDGEMENT = new Set([
  "studio.vision",
  "studio.vision-talk",
  "studio.vision-check",
  "studio.vision-words",
  "studio.brainstorm",
  "studio.explain",
  "studio.areas",
  "studio.codebase.map",
  "studio.map",
  "studio.map.revise",
  "studio.map.agree",
  "studio.coverage",
  "studio.value",
]);

export const modelKind = (job: string): StudioModelKind =>
  JUDGEMENT.has(job) ? "judgement" : "checking";

/** The models asked before the utility model for `job`; empty when it goes straight to that. */
export function firstModels(job: string, settings?: Settings["studioModels"]): ModelChoice[] {
  if (!settings) return [];
  const kind = modelKind(job);
  const { provider, model } = settings[kind];
  if (provider !== "auto") return [{ provider, model }];
  if (kind === "checking") return [];
  return Object.entries(STUDIO_AUTO_JUDGEMENT).map(([p, m]) => ({ provider: p, model: m }));
}
