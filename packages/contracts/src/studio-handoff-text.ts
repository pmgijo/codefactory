import { isNonProduct } from "./studio-home-check";
import type {
  StudioCodeRef,
  StudioContract,
  StudioLegacyModule,
  StudioLegacyRule,
} from "./studio-legacy";
import {
  type CapabilityTrace,
  type TraceMark,
  type TraceRule,
  traceFileName,
} from "./studio-trace";

/**
 * The words Studio hands on: what an epic carries over from the old app, as things for the
 * builder to verify, and a capability's trace as the markdown file kept in the repository.
 * Plain functions, so the server writes exactly what Studio shows.
 */

/** What a target epic carries over from the old app: rules to meet, retired rules, contracts. */
export interface EpicLegacy {
  features: string[];
  /** The features' ids, to find them in a capability's trace. */
  featureIds: string[];
  rules: StudioLegacyRule[];
  retired: StudioLegacyRule[];
  contracts: StudioContract[];
}

/** The legacy features carried over by an epic (linked to it), with their rules and contracts. */
export function epicLegacy(epicId: string, inventory: StudioLegacyModule[]): EpicLegacy {
  const out: EpicLegacy = { features: [], featureIds: [], rules: [], retired: [], contracts: [] };
  for (const mod of inventory) {
    for (const f of mod.features) {
      if (f.epicId !== epicId || f.treatment === "retire" || isNonProduct(mod.module, f)) continue;
      out.features.push(`${f.id} ${f.name}`);
      out.featureIds.push(f.id);
      for (const r of f.rules) (r.status === "retired" ? out.retired : out.rules).push(r);
      for (const id of f.contractIds) {
        const c = mod.contracts.find((x) => x.id === id);
        if (c && !out.contracts.some((x) => x.id === c.id)) out.contracts.push(c);
      }
    }
  }
  return out;
}

/** How the builder treats the old app's rules: verify each, build only what is missing and fits. */
export const VERIFY_RULES =
  "These come from the map of the old app, not from a person. Verify each one against this app's code before building anything for it: it may already be done here, or be different on purpose. Build a rule only when you verified it is missing and it fits this story and how this app is used; a missing rule that doesn't fit goes in the pull request under \"Not built\", with its id and why. Don't build a rule you couldn't verify: list it under \"Not verified\", with its id and why. Reviewer: check each rule was verified this way, and that nothing unverified or out of context was built.";

export const at = (ref: StudioCodeRef | null) =>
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
export function legacyLines(l: EpicLegacy, ref?: TraceRef): string[] {
  if (l.features.length === 0) return [];
  if (ref) return traceVerifyLines(l, ref);
  return [
    "",
    `## Old app's rules to verify (${l.features.join(", ")})`,
    VERIFY_RULES,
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
  const out: EpicLegacy = { features: [], featureIds: [], rules: [], retired: [], contracts: [] };
  for (const mod of inventory) {
    for (const f of mod.features) {
      if (
        f.capabilityId !== capabilityId ||
        f.treatment === "retire" ||
        isNonProduct(mod.module, f)
      )
        continue;
      out.features.push(`${f.id} ${f.name}`);
      out.featureIds.push(f.id);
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
  "no-gap": "No gap found",
  unaccounted: "Not accounted for",
  "not-compared": "Not compared",
  "expected-change": "Expected to change",
};

const ORDER: TraceRule["status"][] = [
  "different",
  "missing",
  "unaccounted",
  "not-compared",
  "only-new",
  "no-gap",
  "matches",
  "expected-change",
];

/** A trace's rules with what needs work first (different, missing), then the rest; stable. */
export function sortRules(rules: TraceRule[]): TraceRule[] {
  return rules
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ORDER.indexOf(a.r.status) - ORDER.indexOf(b.r.status) || a.i - b.i)
    .map((x) => x.r);
}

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
            `- ${f.id} ${f.name} (${f.oldAt || f.module}) -> ${f.treatment === "retire" ? `not applicable${f.reason ? `: ${f.reason}` : ""}` : `${f.newName || "not in the new app yet"}: ${f.summary} [${MARK[f.mark]}]`}`,
        )),
    "",
    "## Business rules",
    ...(t.rules.length === 0
      ? ["None."]
      : [
          "| Parity | Rule | Old app | New app | Link |",
          "| --- | --- | --- | --- | --- |",
          ...sortRules(t.rules).map(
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

/**
 * What a story's brief takes from its capability's trace. The story and its criteria stay the
 * job: the trace only says how each old rule compares today, so the builder starts from what
 * differs, and lists what the story touches as background. Long lists are cut, pointing at the
 * repository file for the rest, and a guess the compare made with low confidence isn't passed on.
 */
export interface TraceRef {
  trace: CapabilityTrace;
  /** The files the story is to change; empty when unknown. */
  targets: string[];
}

const CAP = { rules: 15, contracts: 5, fields: 12, touches: 8 } as const;

const traceFile = (t: CapabilityTrace) => `.codefactory/studio/trace/${traceFileName(t.name)}`;
const pathOf = (at: string) => at.replace(/:\d+(?::\d+)?$/, "").replace(/^\.\//, "");

/** A compare's word on a rule, unless it was a low-confidence guess. */
function compared(t: CapabilityTrace, id: string): TraceRule | null {
  const r = t.rules.find((x) => x.id === id);
  return r && r.status !== "not-compared" && r.status !== "unaccounted" && r.confidence !== "low"
    ? r
    : null;
}

const SAYS: Record<string, string> = {
  different: "the new app does it differently",
  missing: "not found in the new app",
  "only-new": "only the new app does it",
  "expected-change":
    "expected to change in the new app (about the old screens or plumbing), not compared",
};

const more = (n: number, what: string, t: CapabilityTrace) =>
  n > 0 ? [`${n} more ${what} in ${traceFile(t)}.`] : [];

/** The Verify section, with each rule's compare result, matches folded into one line. */
export function traceVerifyLines(l: EpicLegacy, ref: TraceRef): string[] {
  const t = ref.trace;
  const matched = l.rules.filter((r) => {
    const s = compared(t, r.id)?.status;
    return s === "matches" || s === "no-gap";
  });
  const rank: Record<string, number> = { different: 0, missing: 1 };
  const order = (r: StudioLegacyRule) => rank[compared(t, r.id)?.status ?? ""] ?? 2;
  const open = l.rules.filter((r) => !matched.includes(r)).sort((a, b) => order(a) - order(b));
  const shown = open.slice(0, CAP.rules);
  const contracts = l.contracts.slice(0, CAP.contracts);
  const off = t.features.filter((f) => f.treatment === "retire");
  return [
    "",
    `## Old app's rules to verify (${l.features.join(", ")})`,
    VERIFY_RULES,
    ...shown.map((r) => {
      const c = compared(t, r.id);
      const note = c
        ? `; compare: ${SAYS[c.status] ?? c.status}${c.newAt ? ` (${c.newAt})` : ""}${c.mark === "guess" ? ", a guess" : ""}`
        : "";
      return `- [ ] Verify: ${ruleCriterion(r)}${at(r.code)}${note}`;
    }),
    ...more(open.length - shown.length, "rules to verify", t),
    ...(matched.length > 0
      ? [
          `${matched.length} more ${matched.length === 1 ? "rule already matches" : "rules already match"} the old app: keep ${matched.length === 1 ? "it" : "them"} true.`,
        ]
      : []),
    ...contracts.map(
      (c) =>
        `- [ ] Verify: [${c.id}] for the same input, the call to ${c.target || c.name} sends the same payload as the legacy code did (fields below); add a contract test only where it doesn't`,
    ),
    ...more(l.contracts.length - contracts.length, "contracts", t),
    ...(l.retired.length > 0 || off.length > 0
      ? [
          "",
          "Not to be built:",
          ...off.map(
            (f) => `- ${f.id} ${f.name}: not applicable${f.reason ? `, ${f.reason}` : ""}`,
          ),
          ...l.retired.map((r) => `- [${r.id}] ${r.statement}: ${r.reason ?? "retired"}`),
        ]
      : []),
    ...(contracts.length > 0
      ? ["", "## Downstream contracts", ...contracts.flatMap((c) => contractLines(c, t))]
      : []),
  ].filter((line, i, all) => line !== "" || all[i - 1] !== "");
}

function contractLines(c: StudioContract, t: CapabilityTrace): string[] {
  const traced = t.contracts.find((x) => x.id === c.id);
  const fields = c.fields.slice(0, CAP.fields);
  return [
    `### ${c.id} ${c.name}${at(c.code)}`,
    c.target ? `Target: ${c.target}` : "",
    ...fields.map((f) => {
      const tf = traced?.fields.find((x) => x.name === f.name);
      const differs =
        tf && tf.result !== "matches" && tf.result !== "not-compared" && tf.mark !== "unchecked";
      return `- \`${f.name}\`${f.type ? ` (${f.type})` : ""}${f.values.length ? `, one of: ${f.values.join(", ")}` : ""}${f.mapsFrom ? `, from ${f.mapsFrom}` : ""}${differs ? `; compare: the new app fills it from ${tf.newFrom || "something else"}` : ""}`;
    }),
    ...more(c.fields.length - fields.length, "fields", t),
  ];
}

/**
 * Background for a story: what of the capability it touches, in both apps. Only the old features
 * of its own epic, and only the screens, endpoints and data in the files it is to change.
 */
export function traceReferenceLines(l: EpicLegacy, ref: TraceRef): string[] {
  const t = ref.trace;
  const mine = t.features.filter((f) => l.featureIds.includes(f.id) && f.treatment !== "retire");
  const inTargets = (at: string) =>
    ref.targets.length === 0 ? false : ref.targets.some((p) => pathOf(at) === pathOf(p));
  const screens = t.screens.filter((s) => inTargets(s.at));
  const data = t.data.filter((d) => inTargets(d.at));
  if (mine.length === 0 && screens.length === 0 && data.length === 0) return [];
  return [
    "",
    "## Reference: what this touches",
    "Background from the old and new apps' code, not extra scope: the story and its criteria above are the job.",
    ...mine
      .slice(0, CAP.touches)
      .map(
        (f) =>
          `- ${f.name}: old ${f.oldAt || "app"}, new ${f.newAt || "not found yet"}${f.mark === "guess" ? " (a guess)" : ""}`,
      ),
    ...screens
      .slice(0, CAP.touches)
      .map((s) => `- ${s.kind === "endpoint" ? "Endpoint" : "Screen"}: ${s.name} (${s.at})`),
    ...data.slice(0, CAP.touches).map((d) => `- Data: ${d.name} (${d.at})`),
    `Full trace: ${traceFile(t)}`,
  ];
}
