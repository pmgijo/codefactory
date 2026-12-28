import {
  STUDIO_CODE_SOURCE,
  type StudioChange,
  type StudioDebater,
  type StudioDebateTurn,
  type StudioDoc,
} from "@codefactory/contracts";

/**
 * What the Review page says about a change, worked out from the change itself: its kind, a
 * plain title, what it does to the backlog and how the specialists voted. No new data; it reads
 * the changeset and the run's debate.
 */

/** The four kinds a person sorts changes by. */
export type ChangeKind = "new" | "changed" | "retire" | "decide" | "bug";

export const KIND_LABEL: Record<ChangeKind, string> = {
  new: "New",
  changed: "Changed",
  retire: "Retire",
  decide: "Pick a side",
  bug: "Bug",
};

/** A change that needs a side picked, not a plain accept. */
export const sided = (c: StudioChange) => c.op === "conflict" || c.op === "dispute";

export function kindOf(c: StudioChange): ChangeKind {
  if (sided(c)) return "decide";
  if (c.op === "add-bug") return "bug";
  if (c.op.startsWith("add-")) return "new";
  if (c.op === "merge-capabilities") return "retire";
  return "changed";
}

const STATE_WORD = { built: "built", partial: "partly built", missing: "not started" } as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function capabilityOf(doc: StudioDoc, id: string | null) {
  if (!id) return null;
  for (const d of doc.domains) {
    const c = d.capabilities.find((x) => x.id === id);
    if (c) return { capability: c, feature: d.name };
  }
  return null;
}

/** Where a change lands: its feature, then its capability, when it has one. */
export function pathOf(doc: StudioDoc, c: StudioChange): { feature: string; capability: string } {
  const known = capabilityOf(doc, c.capabilityId);
  return {
    feature: known?.feature ?? c.domain ?? "",
    capability: known?.capability.name ?? c.capability?.name ?? "",
  };
}

/** The change's findings include one from the code. */
export const codeBacked = (doc: StudioDoc, c: StudioChange) =>
  doc.evidence.some((e) => c.evidence.includes(e.id) && e.sourceId === STUDIO_CODE_SOURCE);

/** A capability the code already does, fully or in part: a fact to keep, not new work. */
export const isFact = (doc: StudioDoc, c: StudioChange) =>
  c.op === "add-capability" &&
  !!c.capability &&
  c.capability.state !== "missing" &&
  codeBacked(doc, c);

/** The change as a plain sentence: "Mark Desktop app as partly built", "Add epic Search". */
export function plainTitle(doc: StudioDoc, c: StudioChange): string {
  const cap = pathOf(doc, c).capability || "this capability";
  switch (c.op) {
    // A capability reads as itself; a new one says so. Work reads as the work.
    case "add-capability":
      return c.capability?.name ?? cap;
    case "add-epic":
      return c.epic?.title ?? c.title.replace(/^Add epic (.+) to .+$/, "$1");
    case "add-story":
      return c.story?.title ?? c.title.replace(/^Add story (.+) to .+$/, "$1");
    case "add-bug":
      return c.story?.title ?? c.parity?.subject ?? c.title;
    case "edit-story":
      return `Reword story ${c.story?.title ?? c.title.replace(/^Reword story /, "")}`;
    case "merge-capabilities":
      return `Retire ${plural(c.mergeIds.length, "capability", "capabilities")} into ${cap}`;
    case "conflict":
    case "dispute":
      // Asked as the question the person has to answer, short and without internal references.
      return questionOf(c.title, cap) || `Which way to go on ${cap}?`;
    case "edit-capability": {
      const f = c.fields ?? {};
      const keys = Object.keys(f);
      if (keys.length === 1 && f.state) return `Mark ${cap} as ${STATE_WORD[f.state]}`;
      if (keys.length === 1 && f.name) return `Rename ${cap} to ${f.name}`;
      if (keys.length === 1 && "gap" in f)
        return f.gap ? `Update the gap in ${cap}` : `Close the gap in ${cap}`;
      if (keys.length === 1 && f.summary) return `Update the description of ${cap}`;
      const parts = [
        f.name && "name",
        f.state && "status",
        f.summary && "description",
        "gap" in f && "gap",
      ].filter(Boolean);
      return `Update ${cap}: ${parts.join(", ")}`;
    }
  }
}

/**
 * A dispute's title as a plain question: without the capability's name in front (the row shows
 * it as a label), story and epic numbers, or a second sentence.
 */
export function questionOf(title: string, cap: string): string {
  let t = title.trim();
  if (cap && t.toLowerCase().startsWith(`${cap.toLowerCase()}:`)) t = t.slice(cap.length + 1);
  t = t
    .replace(
      /\b(?:stories|story|epics|epic)\s+\d+(?:\.\d+)?(?:\s*(?:,|and|&)\s*\d+(?:\.\d+)?)*/gi,
      "",
    )
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  const q = t.indexOf("?");
  const first = q > 0 ? t.slice(0, q + 1) : (t.split(/(?<=[.!])\s/)[0] ?? t);
  const out = first.replace(/^[\s,:;-]+/, "").trim();
  return out ? (out[0]?.toUpperCase() ?? "") + out.slice(1) : "";
}

/** What accepting does to the backlog, in one line. */
export function impactLine(c: StudioChange): string {
  switch (c.op) {
    case "add-capability": {
      const epics = c.capability?.epics ?? [];
      const stories = epics.reduce((n, e) => n + e.stories.length, 0);
      return epics.length
        ? `Adds a capability with ${plural(epics.length, "epic")} and ${plural(stories, "story", "stories")}`
        : "Adds a capability, with no epics yet";
    }
    case "add-epic":
      return `Adds 1 epic and ${plural(c.epic?.stories.length ?? 0, "story", "stories")}`;
    case "add-story":
      return "Adds 1 story";
    case "add-bug":
      return "Adds 1 bug story";
    case "edit-story":
      return "Rewords 1 story; nothing is added or removed";
    case "merge-capabilities":
      return `Folds ${plural(c.mergeIds.length, "capability", "capabilities")} into one`;
    case "conflict":
    case "dispute":
      return "Nothing changes until you pick a side";
    case "edit-capability": {
      const keys = Object.keys(c.fields ?? {});
      if (keys.length === 1 && keys[0] === "state") return "Changes the status only";
      if (keys.length === 1 && keys[0] === "name") return "Changes the name only";
      return "Changes the capability's details; no epics or stories change";
    }
  }
}

export interface Verdict {
  who: StudioDebater;
  /** Where they ended up on the change's capability, after the lead revised the draft. */
  verdict: "agree" | "concern" | "object";
  /** They raised something in the first round that the revision dealt with. */
  revised: boolean;
  /** For a concern still open: whether it needs the person or is only a note. */
  concern: "revise" | "human" | "minor" | null;
  line: string;
}

/**
 * Each specialist's final position on the capability a change belongs to. The panel debates a
 * capability as a whole: round one critiques the lead's draft (nearly always with concerns), the
 * lead revises, and only those whose concerns are still open answer again. So a first-round
 * concern is feedback, not a vote: someone not asked again was satisfied by the revision. The
 * debate about the whole map is left out, since it isn't about any one change.
 */
export function verdictsOf(doc: StudioDoc, c: StudioChange): Verdict[] {
  if (!c.capabilityId) return [];
  const debate: StudioDebateTurn[] = doc.scans.find((s) => s.id === c.runId)?.debate ?? [];
  const mine = debate.filter((t) => t.capabilityId === c.capabilityId && t.status === "done");
  const revisedOk = mine.some((t) => t.step === "revise" && t.who === "lead");
  const out = new Map<StudioDebater, Verdict>();
  for (const t of mine) {
    if (t.who === "lead" || !t.verdict) continue;
    if (t.step === "critique") {
      const settled = revisedOk ? "agree" : t.verdict;
      out.set(t.who, {
        who: t.who,
        verdict: settled,
        revised: t.verdict !== "agree" && settled === "agree",
        concern: null,
        line: t.line,
      });
    } else if (t.step === "respond") {
      const first = out.get(t.who);
      out.set(t.who, {
        who: t.who,
        verdict: t.verdict,
        revised: t.verdict === "agree" && !!first,
        concern: t.concern ?? null,
        line: t.line || first?.line || "",
      });
    }
  }
  return [...out.values()];
}

/** "4 agree", "3 agree, 1 still has concerns". */
export function verdictSummary(verdicts: Verdict[]): string {
  const n = (v: Verdict["verdict"]) => verdicts.filter((x) => x.verdict === v).length;
  return [
    n("agree") && `${n("agree")} agree`,
    n("concern") && `${n("concern")} still ${n("concern") === 1 ? "has" : "have"} concerns`,
    n("object") && `${n("object")} ${n("object") === 1 ? "objects" : "object"}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** A specialist's concern is still open on the change's capability (a note doesn't count). */
export const openConcern = (doc: StudioDoc, c: StudioChange) =>
  verdictsOf(doc, c).find((v) => v.verdict !== "agree" && v.concern !== "minor") ?? null;

/** At least one specialist still isn't satisfied with the change's capability. */
export const disputed = (doc: StudioDoc, c: StudioChange) =>
  c.op === "dispute" || openConcern(doc, c) !== null;

/** What the specialists raised about the whole map, said once rather than on every change. */
export function mapPoints(doc: StudioDoc, runId: string): { who: StudioDebater; line: string }[] {
  const debate = doc.scans.find((s) => s.id === runId)?.debate ?? [];
  return debate
    .filter(
      (t) =>
        !t.capabilityId &&
        t.who !== "lead" &&
        t.status === "done" &&
        t.line &&
        t.step === "critique",
    )
    .map((t) => ({ who: t.who, line: t.line }));
}
