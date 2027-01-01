import {
  inFocus,
  isNonProduct,
  notApplicableRules,
  type StudioCapability,
  type StudioView,
  type TraceParity,
  traceParity,
} from "@codefactory/contracts";

/**
 * Parity's capabilities, from the latest read of the new app (the same list What exists shows),
 * not from the map the last gap analysis saved. Each read capability is joined to the map
 * capability it was put on (by name, the rule that puts the read on the map), which is what the
 * old features are matched to, so saved matches and decisions carry over and nothing is matched
 * again. Map capabilities the read doesn't hold stay only where old features point to them.
 */

export type Row = {
  /** Unique on the map: the read's area and capability name, or the map capability's id. */
  key: string;
  /** The map capability it is joined to, named as the latest read names it. */
  cap: StudioCapability;
  area: string;
  areaId: string;
  parity: TraceParity;
  /** Inside the project's focus (or shared); outside it, it is faint and counts as no gap. */
  inFocus: boolean;
};

const name = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
/** How much two names share, as a share of the longer one's words (as when the read is placed). */
function overlap(a: string, b: string): number {
  const x = words(a);
  const y = new Set(words(b));
  if (x.length === 0 || y.size === 0) return 0;
  return x.filter((w) => y.has(w)).length / Math.max(x.length, y.size);
}

/** Each capability of the latest read with where it stands against the old app. */
export function parityRows(view: StudioView): Row[] {
  const skip = notApplicableRules(view.legacy.inventory);
  const live = new Set(
    view.legacy.inventory.flatMap((m) =>
      m.features
        // What is no product (test and script code) gives a capability no old side.
        .filter((f) => f.capabilityId && f.treatment !== "retire" && !isNonProduct(m.module, f))
        .map((f) => f.capabilityId),
    ),
  );
  const mapCaps = view.doc.domains.flatMap((d) => d.capabilities.map((cap) => ({ d, cap })));
  const byName = new Map(mapCaps.map((x) => [name(x.cap.name), x]));
  const row = (key: string, cap: StudioCapability, area: string, areaId: string): Row => ({
    key,
    cap,
    area,
    areaId,
    inFocus: inFocus(cap.scope, view.doc.focus),
    parity: traceParity({
      hasOld: live.has(cap.id),
      parity: view.doc.parity.find((p) => p.capabilityId === cap.id),
      newInApp: cap.newInApp,
      skipRules: skip,
      sameSystems: view.doc.sameSystems,
    }),
  });
  const asIs = view.doc.codebase?.asIs ?? [];
  // Before a read, or with no code, the map is all there is.
  if (asIs.length === 0) return mapCaps.map(({ d, cap }) => row(cap.id, cap, d.name, d.id));
  const used = new Set<string>();
  const out: Row[] = [];
  for (const a of asIs)
    for (const c of a.capabilities) {
      const on =
        byName.get(name(c.name)) ?? mapCaps.find((x) => overlap(x.cap.name, c.name) >= 0.75);
      const key = `${a.name}:${c.name}`;
      const areaId = `read:${a.name}`;
      if (on) {
        used.add(on.cap.id);
        out.push(
          row(
            key,
            { ...on.cap, name: c.name, summary: c.summary || on.cap.summary },
            a.name,
            areaId,
          ),
        );
      } else {
        // Read since the last matching: not on the map yet, so no old feature points to it.
        out.push(
          row(
            key,
            {
              id: key,
              name: c.name,
              summary: c.summary,
              state: c.unfinished.length > 0 ? "partial" : "built",
              gap: null,
              epics: [],
              decision: null,
              evidence: [],
              target: "",
              builtCheck: null,
              confirmed: null,
              newInApp: false,
              scope: null,
            },
            a.name,
            areaId,
          ),
        );
      }
    }
  // What old features point to that the read doesn't hold: kept, so nothing goes missing (also
  // once marked not applicable, so it can be taken back).
  const linked = new Set(
    view.legacy.inventory.flatMap((m) => m.features.map((f) => f.capabilityId).filter(Boolean)),
  );
  for (const { d, cap } of mapCaps)
    if (!used.has(cap.id) && linked.has(cap.id)) out.push(row(cap.id, cap, d.name, d.id));
  return out;
}

/** The rows by area, in the order they come. */
export function parityAreas(rows: Row[]): { id: string; name: string; rows: Row[] }[] {
  const out = new Map<string, { id: string; name: string; rows: Row[] }>();
  for (const r of rows) {
    const g = out.get(r.areaId) ?? { id: r.areaId, name: r.area, rows: [] };
    g.rows.push(r);
    out.set(r.areaId, g);
  }
  return [...out.values()];
}
