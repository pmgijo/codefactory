import { inFocus, STUDIO_CODE_SOURCE, type StudioView } from "@codefactory/contracts";

/** One of synthesis's three inputs: what it holds now, whether it's ready, and what it gives. */
export interface SynthInput {
  key: "vision" | "new" | "old" | "sources";
  page: "vision" | "current" | "sources";
  label: string;
  /** What it holds now, in a few words ("62 built", "4 goals"). */
  value: string;
  ready: boolean;
  /** What synthesis takes from it, in one line. */
  gives: string;
}

/** The vision, the new app, the old app (when there is one) and Sources, as gap analysis reads them. */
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
  const inv = view.legacy.inventory;
  const features = inv.flatMap((m) => m.features.filter((f) => f.treatment !== "retire"));
  const focused = features.filter((f) => inFocus(f.scope, view.doc.focus)).length;
  const modules = view.legacy.modules.length;
  const n = (k: number) => k.toLocaleString();
  const oldApp: SynthInput[] =
    view.legacy.sourceId || inv.length > 0
      ? [
          {
            key: "old",
            page: "current",
            label: "Old app",
            value:
              inv.length === 0
                ? "Not read yet"
                : [
                    `${n(features.length)} features`,
                    `${inv.length} of ${Math.max(modules, inv.length)} modules read`,
                    view.doc.focus ? `${n(focused)} in focus` : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
            ready: inv.length > 0,
            gives:
              "Compared with the new app (Parity); in-focus old features the new app lacks become gaps",
          },
        ]
      : [];
  return [
    {
      key: "vision",
      page: "vision",
      label: "Target vision",
      value: view.vision.goals.length > 0 ? `${view.vision.goals.length} goals` : "Not set",
      ready: view.vision.goals.length > 0,
      gives: "Goals that rank the gaps",
    },
    {
      key: "new",
      page: "current",
      label: "New app",
      value: !view.code.real
        ? "No code yet"
        : cb?.status === "done"
          ? `${built} capabilities`
          : cb?.status === "indexing"
            ? "Reading…"
            : "Not read yet",
      ready: !view.code.real || cb?.status === "done",
      gives: "Read from its code, so nothing built is proposed",
    },
    ...oldApp,
    {
      key: "sources",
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
