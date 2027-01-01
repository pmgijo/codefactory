import type { MappingOption } from "@codefactory/contracts";
import type { MappingPort } from "../evals/mapping-store";
import { readInventory } from "./legacy-files";
import { legacyByCapability } from "./parity-answer";
import type { StudioService } from "./studio-service";

/**
 * What Product Studio brings to the feature-to-capability ground truth: the capabilities on the
 * map to pick from, and where matching put each old feature, read as the compare reads it
 * (retired and non-product features have no place), so the score judges what the compare uses.
 */
export function studioMapping(studio: StudioService): MappingPort {
  return {
    options(projectId) {
      const doc = studio.doc(projectId);
      return doc.domains.flatMap((d) =>
        d.capabilities.map(
          (c): MappingOption => ({ capabilityId: c.id, name: c.name, area: d.name }),
        ),
      );
    },
    matched(projectId) {
      const known = new Set(
        studio
          .doc(projectId)
          .domains.flatMap((d) => d.capabilities)
          .map((c) => c.id),
      );
      const out = new Map<string, string | null>();
      const inventory = readInventory(studio.deps.project(projectId).path);
      for (const [capabilityId, features] of legacyByCapability(inventory)) {
        if (!known.has(capabilityId)) continue;
        for (const f of features) out.set(f.feature.id, capabilityId);
      }
      return out;
    },
  };
}
