import type { StudioDoc, StudioLegacyModule } from "@codefactory/contracts";
import { searchCode, unitsOf } from "./code-index";

/**
 * Systems marked no longer called that the new app's code still seems to call: its addresses
 * (host names, paths) found in the new app's files. Only distinctive addresses are looked for, so
 * a common word never raises a flag.
 */

/** The distinctive addresses the old app calls a system at. */
export function addressesOf(inventory: StudioLegacyModule[], system: string): string[] {
  const out = new Set<string>();
  const want = system.toLowerCase();
  for (const c of inventory.flatMap((m) => m.contracts)) {
    if ((c.system || c.name).toLowerCase() !== want) continue;
    const text = c.target || "";
    for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi))
      out.add(m[1]?.toLowerCase() ?? "");
    for (const m of text.matchAll(/(\/[a-z0-9_{}.-]+){2,}/gi)) {
      const path = m[0]
        .replace(/\{[^}]*\}.*$/, "")
        .replace(/\/$/, "")
        .toLowerCase();
      if (path.length >= 8) out.add(path);
    }
  }
  out.delete("");
  return [...out].slice(0, 6);
}

/** For each dropped system, where the new app still calls it; empty when it doesn't. */
export function droppedCalled(
  root: string,
  doc: StudioDoc,
  inventory: StudioLegacyModule[],
): { system: string; at: string[] }[] {
  const index = unitsOf(doc.appProfiles);
  const out: { system: string; at: string[] }[] = [];
  for (const system of doc.droppedSystems) {
    const terms = addressesOf(inventory, system);
    if (terms.length === 0) continue;
    const at = searchCode(root, index, terms)
      .filter((s) => terms.some((t) => s.text.toLowerCase().includes(t)))
      .map((s) => s.at)
      .slice(0, 5);
    if (at.length > 0) out.push({ system, at });
  }
  return out;
}
