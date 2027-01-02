import { createHash } from "node:crypto";
import {
  STUDIO_CODE_SOURCE,
  type StudioCapability,
  type StudioChange,
  type StudioDoc,
  type StudioDomain,
} from "@codefactory/contracts";
import { blankChange, splitNewCapability } from "./changes";
import { mapIds, stableId } from "./ids";

/**
 * What the code already does is a fact, not a decision: a built or partly built capability the
 * code check backs goes straight onto the map, with no review item. What is worth the person's
 * look is a partly built capability's missing part, as work to add under it. Applied to a run's
 * proposal and, on load, to changes earlier runs left waiting.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** A capability the code check shows the code does, fully or in part. */
export function isFact(doc: StudioDoc, cap: StudioCapability): boolean {
  if (cap.state === "missing") return false;
  const code = new Set(
    doc.evidence.filter((e) => e.sourceId === STUDIO_CODE_SOURCE).map((e) => e.id),
  );
  return cap.evidence.some((id) => code.has(id));
}

/** The map with a capability added under its area (made if new), without its epics. */
export function placeCap(
  domains: StudioDomain[],
  area: string,
  cap: StudioCapability,
): StudioDomain[] {
  if (domains.some((d) => d.capabilities.some((c) => c.id === cap.id))) return domains;
  const bare = { ...cap, epics: [], decision: null };
  const at = domains.findIndex((d) => key(d.name) === key(area));
  if (at < 0)
    return [
      ...domains,
      {
        id: stableId("dom", area || "Other", mapIds(domains)),
        name: area || "Other",
        summary: "",
        capabilities: [bare],
      },
    ];
  return domains.map((d, i) => (i === at ? { ...d, capabilities: [...d.capabilities, bare] } : d));
}

/** The current map with every fact the proposal holds placed on it. */
export function withFacts(
  doc: StudioDoc,
  current: StudioDomain[],
  proposed: StudioDomain[],
): StudioDomain[] {
  let out = current;
  for (const d of proposed)
    for (const c of d.capabilities) if (isFact(doc, c)) out = placeCap(out, d.name, c);
  return out;
}

/** A gap's missing part, without file names: "X, but Y" keeps Y. */
function missingOf(line: string): string {
  const clean = line
    .replace(/\s*\([^()]*\.(?:tsx?|jsx?|py|java|kt|go|rb|cs|md|sql)\b[^()]*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  const m = /^(.+?)[,;]?\s+but\s+(.+)$/i.exec(clean);
  const part = (m?.[1] && m[1].length >= 12 ? m[2] : clean) ?? clean;
  return part.charAt(0).toUpperCase() + part.slice(1);
}

/** The work to close a gap, when no epic was proposed for it. */
export function gapWork(
  runId: string,
  id: string,
  area: string,
  cap: StudioCapability,
): StudioChange | null {
  if (cap.state === "built" || !cap.gap) return null;
  const missing = missingOf(cap.gap.line).slice(0, 300);
  // Its own id: accepting a second epic with the id of one on the map would add nothing.
  const own = createHash("sha1").update(`${id}\n${cap.gap.line}`).digest("hex").slice(0, 8);
  const epicId = `${`gap-${cap.id}`.slice(0, 180)}-${own}`;
  return {
    ...blankChange(runId, "add-epic", area, `Add epic ${missing} to ${cap.name}`),
    id,
    capabilityId: cap.id,
    epicId,
    capability: { ...cap, epics: [] },
    epic: {
      id: epicId,
      title: missing,
      summary: cap.gap.line,
      source: { kind: "code", ref: null, label: "" },
      stories: [
        {
          id: `${epicId}-1`,
          title: missing,
          summary: cap.gap.line,
          acceptanceCriteria: [],
          status: "proposed",
          issue: null,
          handedAt: null,
          jira: null,
          factoryItemId: null,
          fromBrainstorm: false,
          evidence: [],
          kind: "story",
        },
      ],
      jira: null,
      review: null,
      decision: null,
    },
    after: missing,
    why: `Closes the gap: ${cap.gap.line}`,
    evidence: cap.evidence.slice(0, 40),
  };
}

/**
 * Waiting changes from earlier runs, settled the same way: a fact's change is dropped and the
 * capability placed on the map; a partly built one with no work waiting gets its gap as work.
 */
export function settleFacts(doc: StudioDoc): StudioDoc {
  const facts = doc.changes.filter(
    (c) =>
      c.status === "pending" &&
      c.op === "add-capability" &&
      c.capability &&
      isFact(doc, c.capability),
  );
  if (facts.length === 0) return doc;
  let domains = doc.domains;
  const extra: StudioChange[] = [];
  for (const c of facts) {
    const cap = c.capability as StudioCapability;
    domains = placeCap(domains, c.domain, cap);
    // Epics an older change still holds are split out as their own work first.
    const held = splitNewCapability(c).filter((x) => x.op === "add-epic");
    extra.push(...held.filter((x) => !doc.changes.some((y) => y.id === x.id)));
    const hasWork =
      held.length > 0 ||
      doc.changes.some(
        (w) =>
          w.capabilityId === cap.id &&
          w.id !== c.id &&
          (w.op === "add-epic" || w.op === "add-story"),
      );
    const work = hasWork ? null : gapWork(c.runId, `${c.id}:gap`, c.domain, cap);
    if (work && !doc.changes.some((x) => x.id === work.id)) extra.push(work);
  }
  const gone = new Set(facts.map((c) => c.id));
  return { ...doc, domains, changes: [...extra, ...doc.changes.filter((c) => !gone.has(c.id))] };
}

/**
 * Work that reached the map without the person's accept (runs before Review held everything,
 * and breakdowns that filled a capability directly) goes back to Review: each epic's proposed
 * stories become one waiting change, and the epic leaves the map when nothing decided is left in
 * it. Stories they added from a brainstorm, and anything accepted or handed, stay where they are.
 */
export function settleUnreviewed(doc: StudioDoc): StudioDoc {
  const moved: StudioChange[] = [];
  const domains = doc.domains.map((d) => ({
    ...d,
    capabilities: d.capabilities.map((c) => ({
      ...c,
      epics: c.epics.flatMap((e) => {
        const loose = e.stories.filter((s) => s.status === "proposed" && !s.fromBrainstorm);
        if (loose.length === 0) return [e];
        const kept = e.stories.filter((s) => !loose.includes(s));
        const id = `unreviewed-${e.id}`.slice(0, 200);
        if (!doc.changes.some((x) => x.id === id))
          moved.push({
            ...blankChange(
              doc.scans[0]?.id ?? "earlier",
              "add-epic",
              d.name,
              `Add epic ${e.title} to ${c.name}`,
            ),
            id,
            capabilityId: c.id,
            epicId: kept.length ? `${e.id}-review` : e.id,
            epic: { ...e, id: kept.length ? `${e.id}-review` : e.id, stories: loose },
            after: [e.title, e.summary, ...loose.map((s) => `- ${s.title}`)]
              .filter(Boolean)
              .join("\n"),
            why: c.gap?.line ? `Closes the gap: ${c.gap.line}` : "",
          });
        return kept.length ? [{ ...e, stories: kept }] : [];
      }),
    })),
  }));
  if (moved.length === 0) return doc;
  return { ...doc, domains, changes: [...moved, ...doc.changes] };
}
