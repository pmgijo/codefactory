import { STUDIO_CODE_SOURCE, type StudioView } from "@codefactory/contracts";

/** One of synthesis's three inputs: what it holds now, whether it's ready, and what it gives. */
export interface SynthInput {
  page: "vision" | "current" | "sources";
  label: string;
  /** What it holds now, in a few words ("62 built", "4 goals"). */
  value: string;
  ready: boolean;
  /** What synthesis takes from it, in one line. */
  gives: string;
}

/** Vision, Current state and Sources, as synthesis reads them. */
export function synthInputs(view: StudioView): SynthInput[] {
  const cb = view.doc.codebase;
  const built = (cb?.asIs ?? []).reduce((n, d) => n + d.capabilities.length, 0);
  const sources = view.doc.sources.filter((s) => s.kind !== "legacy" && s.kind !== "site").length;
  // The sources' own findings; what the code shows is counted under Current state. Dismissed
  // ones are left out of synthesis, so they're counted apart.
  const dismissed = new Set(view.doc.dismissed);
  const fromSources = view.doc.evidence.filter((e) => e.sourceId !== STUDIO_CODE_SOURCE);
  const claims = fromSources.filter((e) => !dismissed.has(e.id)).length;
  const off = fromSources.length - claims;
  return [
    {
      page: "vision",
      label: "Target vision",
      value: view.vision.goals.length > 0 ? `${view.vision.goals.length} goals` : "Not set",
      ready: view.vision.goals.length > 0,
      gives: "Goals that rank the gaps",
    },
    {
      page: "current",
      label: "What exists",
      value: !view.code.real
        ? "No code yet"
        : cb?.status === "done"
          ? `${built} found`
          : cb?.status === "indexing"
            ? "Reading…"
            : "Not read yet",
      ready: !view.code.real || cb?.status === "done",
      gives: "So nothing built is proposed",
    },
    {
      page: "sources",
      label: "Sources",
      value:
        sources > 0
          ? `${claims} ${claims === 1 ? "finding" : "findings"}${off ? ` (${off} dismissed, not used)` : ""}`
          : "Optional",
      ready: sources > 0,
      gives: "What people ask for",
    },
  ];
}
