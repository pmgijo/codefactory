import type {
  StudioLegacyFeature,
  UpdateLegacyFeatureRequest,
  UpdateLegacyFeaturesRequest,
} from "@codefactory/contracts";
import { badRequest } from "../errors";
import { readInventory, writeModule } from "./legacy-files";

/** One old feature with the person's call on it applied: treatment, capability, epic, reason. */
export function applyFeature(
  f: StudioLegacyFeature,
  req: UpdateLegacyFeatureRequest,
): StudioLegacyFeature {
  return {
    ...f,
    ...(req.treatment !== undefined ? { treatment: req.treatment } : {}),
    ...(req.capabilityId !== undefined ? { capabilityId: req.capabilityId } : {}),
    // A retired feature is built by no epic.
    ...(req.epicId !== undefined ? { epicId: req.epicId } : {}),
    ...(req.treatment === "retire" ? { epicId: null } : {}),
    // Why it's not applicable; gone once it is no longer retired.
    ...(req.reason !== undefined ? { retireReason: req.reason || null } : {}),
    ...(req.treatment !== undefined && req.treatment !== "retire" ? { retireReason: null } : {}),
  };
}

/**
 * The person's call on many old features in one go, each module's file written once. Unknown ids
 * are refused before anything is written.
 */
export function applyFeatures(root: string, req: UpdateLegacyFeaturesRequest): void {
  const asked = new Map(req.items.map((i) => [i.featureId, i]));
  const inventory = readInventory(root);
  const known = new Set(inventory.flatMap((m) => m.features.map((f) => f.id)));
  const unknown = [...asked.keys()].filter((id) => !known.has(id));
  if (unknown.length > 0)
    throw badRequest(`No legacy feature ${unknown[0]}`, "studio_legacy_not_found");
  for (const m of inventory) {
    if (!m.features.some((f) => asked.has(f.id))) continue;
    writeModule(root, {
      ...m,
      features: m.features.map((f) => {
        const r = asked.get(f.id);
        return r ? applyFeature(f, r) : f;
      }),
    });
  }
}
