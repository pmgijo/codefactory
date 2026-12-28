import {
  STUDIO_CODE_SOURCE,
  type StudioArea,
  type StudioDoc,
  type StudioLegacyModule,
} from "@codefactory/contracts";
import { inFolders } from "./folders";

/**
 * The record as one area sees it: its capabilities, the findings from its code, and what the
 * sources say that isn't about another area. A gap analysis of an area works from this, so its
 * brief stays the size of the area however large the product is.
 */

/** A place such as `src/a.ts:12` or `src/a.ts:12-40`, as its file. */
export const fileOf = (at: string) => at.trim().replace(/:\d.*$/, "");

/** The legacy modules' features that belong to the area, by where their code is. */
export function areaInventory(
  area: StudioArea,
  inventory: StudioLegacyModule[],
): StudioLegacyModule[] {
  return inventory.flatMap((m) => {
    const features = m.features.filter((f) =>
      f.code.length > 0
        ? f.code.some((c) => inFolders(area.legacy, c.path))
        : area.legacy.some((d) => d === m.module || m.module.startsWith(`${d}/`)),
    );
    return features.length > 0 ? [{ ...m, features }] : [];
  });
}

/** The capabilities on the map the area holds. */
export function areaCapabilities(
  doc: StudioDoc,
  area: StudioArea,
  inventory: StudioLegacyModule[],
): Set<string> {
  const at = new Map(
    doc.evidence
      .filter((e) => e.sourceId === STUDIO_CODE_SOURCE)
      .map((e) => [e.id, inFolders(area.code, fileOf(e.location))] as const),
  );
  const carried = new Set(
    areaInventory(area, inventory).flatMap((m) => m.features.map((f) => f.capabilityId)),
  );
  const out = new Set<string>();
  for (const d of doc.domains) {
    const own = d.name.trim().toLowerCase() === area.name.trim().toLowerCase();
    for (const c of d.capabilities) {
      const places = c.evidence.flatMap((id) => at.get(id) ?? []);
      const here = places.filter(Boolean).length;
      // An app holds whatever touches it; an area, what is mostly its own.
      const holds = area.kind === "app" ? here > 0 : here * 2 > places.length;
      if (own || holds || carried.has(c.id)) out.add(c.id);
    }
  }
  return out;
}

export function scopeDoc(
  doc: StudioDoc,
  area: StudioArea | null,
  inventory: StudioLegacyModule[],
): StudioDoc {
  if (!area) return doc;
  const mine = areaCapabilities(doc, area, inventory);
  const live = new Set(area.live);
  const site = doc.currentApp?.sourceId;
  return {
    ...doc,
    domains: doc.domains
      .map((d) => ({ ...d, capabilities: d.capabilities.filter((c) => mine.has(c.id)) }))
      .filter((d) => d.capabilities.length > 0),
    evidence: doc.evidence.filter((e) => {
      if (e.sourceId === STUDIO_CODE_SOURCE) return inFolders(area.code, fileOf(e.location));
      if (e.sourceId === site) return live.has(e.id.replace(/^site:/, ""));
      return !e.capabilityId || mine.has(e.capabilityId);
    }),
    currentApp: doc.currentApp
      ? { ...doc.currentApp, items: doc.currentApp.items.filter((i) => live.has(i.id)) }
      : null,
    parity: doc.parity.filter((p) => mine.has(p.capabilityId)),
  };
}
