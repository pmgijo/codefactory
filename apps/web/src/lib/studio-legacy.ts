import type {
  StudioCapability,
  StudioContract,
  StudioDoc,
  StudioLegacyFeature,
  StudioLegacyModule,
  StudioStoryProgress,
  StudioView,
} from "@codefactory/contracts";

/** A legacy feature with the module it came from. */
export interface LegacyFeatureRow {
  module: StudioLegacyModule;
  feature: StudioLegacyFeature;
}

/** Every legacy feature of the inventory, with its module. */
export function legacyFeatures(view: StudioView): LegacyFeatureRow[] {
  return view.legacy.inventory.flatMap((module) =>
    module.features.map((feature) => ({ module, feature })),
  );
}

/**
 * A legacy feature is a gap until the person decides: carried over and linked to a target epic,
 * or retired.
 */
export const isGap = (f: StudioLegacyFeature) =>
  f.treatment !== "retire" && !(f.treatment === "carry" && f.epicId);

/** Where a contract stands: no story points at it, its stories are under way, or one merged. */
export type ContractState = "none" | "building" | "merged";

/** Per capability: business rules and contracts, and how many are covered. */
export interface LegacyCoverage {
  features: number;
  rules: number;
  covered: number;
  retired: number;
  gaps: number;
  contracts: { contract: StudioContract; state: ContractState }[];
}

function epicStoryState(
  doc: StudioDoc,
  epicId: string | null,
  progress: Record<string, StudioStoryProgress>,
): ContractState {
  if (!epicId) return "none";
  const epic = doc.domains
    .flatMap((d) => d.capabilities.flatMap((c) => c.epics))
    .find((e) => e.id === epicId);
  const stories = (epic?.stories ?? []).filter((s) => s.status !== "rejected");
  if (stories.length === 0) return "none";
  return stories.some((s) => progress[s.id]?.stage === "merged") ? "merged" : "building";
}

/**
 * Coverage of the legacy rules under one capability (or all, with `capabilityId` null): a rule
 * is covered when its feature is carried over by a target epic, retired when it or its feature
 * was retired, and a gap otherwise. A contract's test counts as merged once a story of the epic
 * that carries its feature merged (the story's criteria hold the contract test).
 */
export function legacyCoverage(view: StudioView, capabilityId: string | null): LegacyCoverage {
  const rows = legacyFeatures(view).filter(
    (r) => capabilityId === null || r.feature.capabilityId === capabilityId,
  );
  const out: LegacyCoverage = {
    features: rows.length,
    rules: 0,
    covered: 0,
    retired: 0,
    gaps: 0,
    contracts: [],
  };
  for (const { module, feature } of rows) {
    for (const r of feature.rules) {
      out.rules++;
      if (r.status === "retired" || feature.treatment === "retire") out.retired++;
      else if (!isGap(feature)) out.covered++;
      else out.gaps++;
    }
    if (feature.treatment === "retire") continue;
    for (const id of feature.contractIds) {
      const contract = module.contracts.find((c) => c.id === id);
      if (!contract || out.contracts.some((c) => c.contract.id === id)) continue;
      out.contracts.push({
        contract,
        state: epicStoryState(view.doc, feature.epicId, view.progress),
      });
    }
  }
  return out;
}

/** The legacy features of a capability. */
export function capabilityLegacy(
  view: StudioView,
  capability: StudioCapability,
): LegacyFeatureRow[] {
  return legacyFeatures(view).filter((r) => r.feature.capabilityId === capability.id);
}

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The whole rule inventory as a spreadsheet (CSV, which Excel and Sheets open). */
export function ruleInventoryCsv(view: StudioView): string {
  const capabilities = new Map(
    view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
  );
  const epics = new Map(
    view.doc.domains.flatMap((d) =>
      d.capabilities.flatMap((c) => c.epics.map((e) => [e.id, e.title])),
    ),
  );
  const head = [
    "Module",
    "Feature ID",
    "Feature",
    "Capability",
    "Treatment",
    "Target epic",
    "Rule ID",
    "Rule",
    "Status",
    "New rule",
    "Retired because",
    "Code",
    "Coverage",
  ];
  const lines = [head.join(",")];
  for (const { module, feature } of legacyFeatures(view)) {
    for (const r of feature.rules) {
      const coverage =
        r.status === "retired" || feature.treatment === "retire"
          ? "Retired"
          : isGap(feature)
            ? "Gap"
            : "Covered";
      lines.push(
        [
          module.module,
          feature.id,
          feature.name,
          (feature.capabilityId && capabilities.get(feature.capabilityId)) ||
            feature.capabilityName,
          feature.treatment === "carry"
            ? "Carry over"
            : feature.treatment === "retire"
              ? "Retire"
              : "",
          (feature.epicId && epics.get(feature.epicId)) || "",
          r.id,
          r.statement,
          r.status,
          r.newStatement ?? "",
          r.reason ?? "",
          r.code ? `${r.code.path}${r.code.line ? `:${r.code.line}` : ""}` : "",
          coverage,
        ]
          .map((v) => cell(String(v)))
          .join(","),
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Start a download of `text` as a file. */
export function download(name: string, text: string, type = "text/csv"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
