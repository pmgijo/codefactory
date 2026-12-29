import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioDoc,
  type StudioDomain,
} from "@codefactory/contracts";
import { heldBack } from "./changes";
import { mapIds, stableId } from "./ids";
import { overlap } from "./value-gate";

/**
 * What the code already does, put straight on the map before a synthesis: facts need no debate
 * and no review. A capability already there (by name) takes the code's word on how far it is
 * built; the rest are added. The panel is then left with one question: what is still missing.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const SAME = 0.75;

export function seedMap(doc: StudioDoc): StudioDomain[] {
  const asIs = doc.codebase?.asIs ?? [];
  if (asIs.length === 0) return doc.domains;
  const code = doc.evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE);
  let out = doc.domains;
  for (const area of asIs)
    for (const c of area.capabilities) {
      const evidence = code
        .filter((e) => c.at.includes(e.location) || c.unfinished.some((u) => e.claim.includes(u)))
        .map((e) => e.id)
        .slice(0, 40);
      const caps = out.flatMap((d) => d.capabilities);
      const was =
        caps.find((x) => key(x.name) === key(c.name)) ??
        caps.find((x) => overlap(x.name, c.name) >= SAME);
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
        const held = fact.state === "built" && heldBack(was);
        const merged: StudioCapability = {
          ...was,
          ...(held ? {} : fact),
          evidence: [...new Set([...was.evidence, ...evidence])].slice(0, 200),
        };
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
