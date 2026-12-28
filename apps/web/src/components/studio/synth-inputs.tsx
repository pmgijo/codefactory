import { STUDIO_CODE_SOURCE, type StudioView } from "@codefactory/contracts";

/** One of synthesis's three inputs: what it holds now, whether it's ready, and what it gives. */
export interface SynthInput {
  page: "current" | "vision" | "sources";
  label: string;
  /** What it holds now, in a few words ("62 built", "4 goals"). */
  value: string;
  ready: boolean;
  /** What synthesis takes from it, in one line. */
  gives: string;
}

/** Current state, Vision and Sources, as synthesis reads them. */
export function synthInputs(view: StudioView): SynthInput[] {
  const cb = view.doc.codebase;
  const built = (cb?.asIs ?? []).reduce((n, d) => n + d.capabilities.length, 0);
  const sources = view.doc.sources.filter((s) => s.kind !== "legacy").length;
  // The sources' own findings; what the code shows is counted under Current state. Dismissed
  // ones are left out of synthesis, so they're counted apart.
  const dismissed = new Set(view.doc.dismissed);
  const fromSources = view.doc.evidence.filter((e) => e.sourceId !== STUDIO_CODE_SOURCE);
  const claims = fromSources.filter((e) => !dismissed.has(e.id)).length;
  const off = fromSources.length - claims;
  return [
    {
      page: "current",
      label: "Current state",
      value: !view.code.real
        ? "No code yet"
        : cb?.status === "done"
          ? `${built} built`
          : "Not mapped",
      ready: !view.code.real || cb?.status === "done",
      gives: "What's already built, so it isn't proposed again",
    },
    {
      page: "vision",
      label: "Vision",
      value: view.vision.goals.length > 0 ? `${view.vision.goals.length} goals` : "Not set",
      ready: view.vision.goals.length > 0,
      gives: "The goals that rank the gaps",
    },
    {
      page: "sources",
      label: "Sources",
      value:
        sources > 0
          ? `${claims} ${claims === 1 ? "finding" : "findings"}${off ? ` (${off} dismissed, not used)` : ""}`
          : "None yet",
      ready: sources > 0,
      gives: "What documents and people ask for",
    },
  ];
}
