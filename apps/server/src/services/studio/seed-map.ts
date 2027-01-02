import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioDoc,
  type StudioDomain,
} from "@codefactory/contracts";
import { keepsState } from "./changes";
import { mapIds, stableId } from "./ids";
import { overlap } from "./value-gate";

/**
 * What the code already does, put straight on the map before a synthesis: facts need no debate
 * and no review. A capability is a job, not a name: a read entry takes a capability already there
 * only in its own area, or when the reconcile pass found it the same job as one elsewhere
 * (`capability-reconcile.ts`); a same-named entry of another area becomes a capability of its
 * own. The code's word on how far it is built is taken, its code evidence is what this read
 * found (not what earlier reads merged in), and the panel is left with one question: what is
 * still missing.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const SAME = 0.75;

export function seedMap(doc: StudioDoc): StudioDomain[] {
  const asIs = doc.codebase?.asIs ?? [];
  if (asIs.length === 0) return doc.domains;
  const code = doc.evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE);
  const codeIds = new Set(code.map((e) => e.id));
  // The capabilities given code evidence in this pass: the first entry replaces what earlier
  // reads put there, later ones of the same job add to it.
  const seeded = new Set<string>();
  let out = doc.domains;
  for (const area of asIs)
    for (const c of area.capabilities) {
      const evidence = code
        .filter((e) => c.at.includes(e.location) || c.unfinished.some((u) => e.claim.includes(u)))
        .map((e) => e.id)
        .slice(0, 40);
      const own = out.find((d) => key(d.name) === key(area.name))?.capabilities ?? [];
      const all = out.flatMap((d) => d.capabilities);
      const was =
        own.find((x) => key(x.name) === key(c.name)) ??
        own.find((x) => overlap(x.name, c.name) >= SAME) ??
        // The same job read in another area: one capability with code in several places.
        (c.reconciled?.same ? all.find((x) => key(x.name) === key(c.name)) : undefined);
      const fact = {
        state: c.unfinished.length > 0 ? ("partial" as const) : ("built" as const),
        gap:
          c.unfinished.length > 0
            ? {
                impact: "medium" as const,
                line: c.unfinished.join(" ").slice(0, 1_000),
                goalId: null,
              }
            : null,
      };
      if (was) {
        // The code calling it built again doesn't undo the vision check or the person's "no".
        const held = keepsState(was, fact.state);
        const merged: StudioCapability = {
          ...was,
          ...(held ? {} : fact),
          evidence: [
            ...new Set([
              ...(seeded.has(was.id) ? was.evidence : was.evidence.filter((e) => !codeIds.has(e))),
              ...evidence,
            ]),
          ].slice(0, 200),
        };
        seeded.add(was.id);
        out = out.map((d) => ({
          ...d,
          capabilities: d.capabilities.map((x) => (x.id === was.id ? merged : x)),
        }));
        continue;
      }
      const at = out.findIndex((d) => key(d.name) === key(area.name));
      const taken = mapIds(out);
      const cap: StudioCapability = {
        id: stableId("cap", `${area.name} ${c.name}`, taken),
        name: c.name,
        summary: c.summary,
        ...fact,
        epics: [],
        decision: null,
        evidence,
        target: "",
        builtCheck: null,
        confirmed: null,
        newInApp: false,
        scope: null,
      };
      seeded.add(cap.id);
      out =
        at < 0
          ? [
              ...out,
              {
                id: stableId("dom", area.name, taken),
                name: area.name,
                summary: "",
                capabilities: [cap],
              },
            ]
          : out.map((d, i) => (i === at ? { ...d, capabilities: [...d.capabilities, cap] } : d));
    }
  return out;
}
