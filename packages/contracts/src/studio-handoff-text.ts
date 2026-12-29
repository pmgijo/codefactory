import type {
  StudioCodeRef,
  StudioContract,
  StudioLegacyModule,
  StudioLegacyRule,
} from "./studio-legacy";
import type { CapabilityTrace, TraceMark } from "./studio-trace";

/**
 * The words Studio hands on: what an epic carries over from the old app, as things for the
 * builder to verify, and a capability's trace as the markdown file kept in the repository.
 * Plain functions, so the server writes exactly what Studio shows.
 */

/** What a target epic carries over from the old app: rules to meet, retired rules, contracts. */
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

/**
 * The issue body's lines for what an epic carries over from the old app. The rules come from a
 * map an agent read, so they are to be verified, not built wholesale: the new app may already do
 * one, or differ on purpose. Only a rule verified missing that fits the story and how the new app
 * is used is built; one that doesn't fit, or can't be verified, is listed in the pull request with
 * why. The reviewer checks the same.
 */
export function legacyLines(l: EpicLegacy): string[] {
  if (l.features.length === 0) return [];
  return [
    "",
    `## Old app's rules to verify (${l.features.join(", ")})`,
    "These come from the map of the old app, not from a person. Verify each one against this app's code before building anything for it: it may already be done here, or be different on purpose. Build a rule only when you verified it is missing and it fits this story and how this app is used; a missing rule that doesn't fit goes in the pull request under \"Not built\", with its id and why. Don't build a rule you couldn't verify: list it under \"Not verified\", with its id and why. Reviewer: check each rule was verified this way, and that nothing unverified or out of context was built.",
    ...l.rules.map((r) => `- [ ] Verify: ${ruleCriterion(r)}${at(r.code)}`),
    ...l.contracts.map(
      (c) =>
        `- [ ] Verify: [${c.id}] for the same input, the call to ${c.target || c.name} sends the same payload as the legacy code did (fields, enum values and mappings below); add a contract test only where it doesn't`,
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

/** What a capability carries over from the old app: the features matched to it, not retired. */
export function capabilityLegacy(
  capabilityId: string,
  inventory: StudioLegacyModule[],
): EpicLegacy {
  const out: EpicLegacy = { features: [], rules: [], retired: [], contracts: [] };
  for (const mod of inventory) {
    for (const f of mod.features) {
      if (f.capabilityId !== capabilityId || f.treatment === "retire") continue;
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

const MARK: Record<TraceMark, string> = {
  confirmed: "confirmed",
  guess: "guess, check it",
  unchecked: "not compared",
};

const STATUS: Record<string, string> = {
  matches: "Matches",
  different: "Different",
  missing: "Missing in the new app",
  "only-new": "Only in the new app",
  "not-compared": "Not compared",
};

const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ") || "-";

/**
 * A capability's trace as markdown, the file `.codefactory/studio/trace/<name>.md` kept next to
 * the app, so a person or an agent can follow it without Studio. Guesses stay marked as guesses.
 */
export function traceMarkdown(t: CapabilityTrace): string {
  const lines = [
    `# ${t.name}`,
    "",
    `Area: ${t.area}. ${t.summary}`.trim(),
    ...(t.newInApp ? ["", "New in this app: the old app has nothing like it."] : []),
    "",
    `Old app: ${t.oldModules.join(", ") || "not matched"}. New app: ${t.newUnits.join(", ") || "not found in the code"}.`,
    `Links: ${t.links.confirmed} of ${t.links.total} confirmed, ${t.links.guess} the agents' guesses, the rest not compared yet.`,
    "",
    "## Features",
    ...(t.features.length === 0
      ? ["No feature of the old app is matched to this capability."]
      : t.features.map(
          (f) =>
            `- ${f.id} ${f.name} (${f.oldAt || f.module}) -> ${f.treatment === "retire" ? `not applicable${f.reason ? `: ${f.reason}` : ""}` : `${f.newAt || "not in the new app yet"} [${MARK[f.mark]}]`}`,
        )),
    "",
    "## Business rules",
    ...(t.rules.length === 0
      ? ["None."]
      : [
          "| Parity | Rule | Old app | New app | Link |",
          "| --- | --- | --- | --- | --- |",
          ...t.rules.map(
            (r) =>
              `| ${STATUS[r.status]} | ${cell(`${r.id} ${r.text}`)} | ${cell(r.oldAt)} | ${cell(r.newAt)} | ${MARK[r.mark]} |`,
          ),
        ]),
    "",
    "## Screens and endpoints",
    ...(t.steps.length > 0
      ? ["Old app, how a person goes through it:", ...t.steps.map((s, i) => `${i + 1}. ${s}`), ""]
      : []),
    ...(t.screens.length === 0
      ? ["No screen or endpoint found in the new app's files for it."]
      : t.screens.map((s) => `- ${s.kind}: ${s.name} (${s.at})`)),
    "",
    "## Data",
    ...(t.data.length === 0
      ? ["No data model found in the new app's files for it."]
      : t.data.map((d) => `- ${d.name} (${d.at})`)),
    "",
    "## Downstream services",
    ...(t.contracts.length === 0
      ? ["It sends nothing to other systems that the old app's map shows."]
      : t.contracts.flatMap((c) => [
          `### ${c.id} ${c.name}`,
          [c.system, c.target, c.oldAt && `old ${c.oldAt}`, c.newAt && `new ${c.newAt}`]
            .filter(Boolean)
            .join(" · "),
          c.compared > 0
            ? `${c.same} of ${c.compared} compared fields send the same value.`
            : "Not compared yet.",
          "",
          "| Field | Type | Old app fills it from | New app fills it from | Parity |",
          "| --- | --- | --- | --- | --- |",
          ...c.fields.map(
            (f) =>
              `| ${cell(f.name)} | ${cell(f.type)} | ${cell(f.oldFrom)} | ${cell(f.newFrom)} | ${STATUS[f.result]} |`,
          ),
          "",
        ])),
  ];
  return `${lines
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n")
    .trim()}\n`;
}
