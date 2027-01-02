/**
 * Ids for the map's domains and capabilities that read as what they name and come out the same on
 * every machine: `dom.valuation`, `cap.valuation-site-visit`. An id is given once, when the domain
 * or capability first goes on the map, and kept from then on, also when it is renamed, so the
 * map in the repository and the legacy inventory that points at it keep matching.
 */

/** Lower-case words joined by dashes, ASCII only. */
export function slug(text: string): string {
  return (
    text
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/, "") || "item"
  );
}

/** A new id for a domain or capability, unique among `taken` (which it joins). */
export function stableId(kind: "dom" | "cap", name: string, taken: Set<string>): string {
  const base = `${kind}.${slug(name)}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Every domain and capability id on a map, for `stableId`. */
export function mapIds(domains: { id: string; capabilities: { id: string }[] }[]): Set<string> {
  return new Set(domains.flatMap((d) => [d.id, ...d.capabilities.map((c) => c.id)]));
}
