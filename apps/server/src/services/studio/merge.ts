import { randomUUID } from "node:crypto";
import type {
  StudioCapability,
  StudioDomain,
  StudioEpic,
  StudioStory,
} from "@codefactory/contracts";
import type { ScanAnswer } from "./prompts";

/**
 * Merge a scan's answer into the backlog. Names match case- and space-insensitively, so a rescan
 * updates what's there rather than duplicating it. A story the person already decided on
 * (accepted, rejected, handed) is never changed or dropped; a proposed one takes the scan's new
 * wording, and is dropped when the scan no longer proposes it. With a `focus`, domains the scan
 * left out stay as they are.
 */

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const id = () => randomUUID();

function byName<T>(items: T[], name: (t: T) => string): Map<string, T> {
  return new Map(items.map((t) => [key(name(t)), t]));
}

/**
 * True when the person decided on the story, or added it from a brainstorm: it must survive a
 * rescan untouched.
 */
const decided = (s: StudioStory) => s.status !== "proposed" || s.fromBrainstorm;

const keepDecided = (stories: StudioStory[]) => stories.filter(decided);

function mergeStories(
  old: StudioStory[],
  fresh: ScanAnswer["domains"][number]["capabilities"][number]["epics"][number]["stories"],
): StudioStory[] {
  const known = byName(old, (s) => s.title);
  const seen = new Set<string>();
  const out: StudioStory[] = [];
  for (const f of fresh) {
    const k = key(f.title);
    if (seen.has(k)) continue;
    seen.add(k);
    const was = known.get(k);
    if (was && decided(was)) out.push(was);
    else
      out.push({
        id: was?.id ?? id(),
        title: f.title,
        summary: f.summary,
        acceptanceCriteria: f.acceptanceCriteria,
        status: "proposed",
        issue: null,
        handedAt: null,
        jira: null,
        fromBrainstorm: false,
      });
  }
  // Decided stories the scan didn't mention stay.
  for (const s of old) if (decided(s) && !seen.has(key(s.title))) out.push(s);
  return out;
}

function mergeEpics(
  old: StudioEpic[],
  fresh: ScanAnswer["domains"][number]["capabilities"][number]["epics"],
): StudioEpic[] {
  const known = byName(old, (e) => e.title);
  const seen = new Set<string>();
  const out: StudioEpic[] = [];
  for (const f of fresh) {
    const k = key(f.title);
    if (seen.has(k)) continue;
    seen.add(k);
    const was = known.get(k);
    out.push({
      id: was?.id ?? id(),
      title: f.title,
      summary: f.summary,
      source: f.source,
      stories: mergeStories(was?.stories ?? [], f.stories),
      jira: was?.jira ?? null,
      review: was?.review ?? null,
    });
  }
  for (const e of old) {
    if (seen.has(key(e.title))) continue;
    const stories = keepDecided(e.stories);
    if (stories.length > 0) out.push({ ...e, stories });
  }
  return out;
}

function mergeCapabilities(
  old: StudioCapability[],
  fresh: ScanAnswer["domains"][number]["capabilities"],
): StudioCapability[] {
  const known = byName(old, (c) => c.name);
  const seen = new Set<string>();
  const out: StudioCapability[] = [];
  for (const f of fresh) {
    const k = key(f.name);
    if (seen.has(k)) continue;
    seen.add(k);
    const was = known.get(k);
    out.push({
      id: was?.id ?? id(),
      name: f.name,
      summary: f.summary,
      state: f.state,
      gap: f.state === "built" ? null : f.gap,
      epics: mergeEpics(was?.epics ?? [], f.epics),
    });
  }
  for (const c of old) {
    if (seen.has(key(c.name))) continue;
    const epics = c.epics
      .map((e) => ({ ...e, stories: keepDecided(e.stories) }))
      .filter((e) => e.stories.length > 0);
    if (epics.length > 0) out.push({ ...c, epics });
  }
  return out;
}

export function mergeScan(
  domains: StudioDomain[],
  answer: ScanAnswer,
  opts: { focus: boolean },
): StudioDomain[] {
  const known = byName(domains, (d) => d.name);
  const seen = new Set<string>();
  const out: StudioDomain[] = [];
  for (const f of answer.domains) {
    const k = key(f.name);
    if (seen.has(k)) continue;
    seen.add(k);
    const was = known.get(k);
    out.push({
      id: was?.id ?? id(),
      name: f.name,
      summary: f.summary,
      capabilities: mergeCapabilities(was?.capabilities ?? [], f.capabilities),
    });
  }
  for (const d of domains) {
    if (seen.has(key(d.name))) continue;
    if (opts.focus) {
      out.push(d);
      continue;
    }
    const capabilities = mergeCapabilities(d.capabilities, []);
    if (capabilities.length > 0) out.push({ ...d, capabilities });
  }
  return out;
}

/** How many of each level a backlog holds. */
export function countBacklog(domains: StudioDomain[]) {
  let capabilities = 0;
  let epics = 0;
  let stories = 0;
  for (const d of domains)
    for (const c of d.capabilities) {
      capabilities++;
      for (const e of c.epics) {
        epics++;
        stories += e.stories.length;
      }
    }
  return { domains: domains.length, capabilities, epics, stories };
}
