import type {
  StudioCodeRef,
  StudioContract,
  StudioLegacyModule,
  StudioLegacyRule,
} from "@codefactory/contracts";

/** What a target epic carries over from the legacy app: rules to meet, retired rules, contracts. */
export interface EpicLegacy {
  features: string[];
  rules: StudioLegacyRule[];
  retired: StudioLegacyRule[];
  contracts: StudioContract[];
}

/** The legacy features carried over by an epic (linked to it), with their rules and contracts. */
export function epicLegacy(epicId: string, inventory: StudioLegacyModule[]): EpicLegacy {
  const out: EpicLegacy = { features: [], rules: [], retired: [], contracts: [] };
  for (const mod of inventory) {
    for (const f of mod.features) {
      if (f.epicId !== epicId || f.treatment === "retire") continue;
      out.features.push(`${f.id} ${f.name}`);
      for (const r of f.rules) (r.status === "retired" ? out.retired : out.rules).push(r);
      for (const id of f.contractIds) {
        const c = mod.contracts.find((x) => x.id === id);
        if (c && !out.contracts.some((x) => x.id === c.id)) out.contracts.push(c);
      }
    }
  }
  return out;
}

const at = (ref: StudioCodeRef | null) =>
  ref ? ` (legacy: ${ref.path}${ref.line ? `:${ref.line}` : ""})` : "";

/** A rule as an acceptance criterion, carrying its id; a changed rule shows the old beside it. */
export function ruleCriterion(r: StudioLegacyRule): string {
  return r.status === "changed" && r.newStatement
    ? `[${r.id}] ${r.newStatement} (changed from: ${r.statement})`
    : `[${r.id}] ${r.statement}`;
}

/** The issue body's lines for what an epic carries over from the legacy app. */
export function legacyLines(l: EpicLegacy): string[] {
  if (l.features.length === 0) return [];
  return [
    "",
    `Carried over from the legacy app (${l.features.join(", ")}): each business rule keeps its id.`,
    ...l.rules.map((r) => `- [ ] ${ruleCriterion(r)}${at(r.code)}`),
    ...l.contracts.map(
      (c) =>
        `- [ ] [${c.id}] Contract test: for the same input, the call to ${c.target || c.name} sends the same payload as the legacy code did (fields, enum values and mappings below)`,
    ),
    ...(l.retired.length > 0
      ? [
          "",
          "Retired legacy rules (not to be built):",
          ...l.retired.map((r) => `- [${r.id}] ${r.statement}: ${r.reason ?? "retired"}`),
        ]
      : []),
    ...(l.contracts.length > 0
      ? [
          "",
          "## Downstream contracts",
          ...l.contracts.flatMap((c) => [
            `### ${c.id} ${c.name}${at(c.code)}`,
            c.target ? `Target: ${c.target}` : "",
            ...c.fields.map(
              (f) =>
                `- \`${f.name}\`${f.type ? ` (${f.type})` : ""}${f.values.length ? `, one of: ${f.values.join(", ")}` : ""}${f.mapsFrom ? `, from ${f.mapsFrom}` : ""}`,
            ),
          ]),
        ]
      : []),
  ].filter((line, i, all) => line !== "" || all[i - 1] !== "");
}
