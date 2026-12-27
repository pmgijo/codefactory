import type {
  StudioContract,
  StudioLegacyFeature,
  StudioLegacyModule,
  StudioLegacyRule,
} from "@codefactory/contracts";
import { z } from "zod";

/**
 * A legacy module's scan: the prompt, the answer's shape, and the merge into the module's
 * inventory, which keeps every id and every decision the person made on a rescan.
 */

export const LEGACY_SYSTEM = [
  "You are a business analyst reading a legacy application's code to record exactly what it does, so a new product can carry it over without losing a rule.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Ref = z
  .object({
    path: z.string().trim().min(1).max(1_000),
    line: z.int().positive().nullable().catch(null),
  })
  .nullable()
  .catch(null);

export const LegacyAnswer = z.object({
  features: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(300),
        summary: z.string().trim().max(2_000).default(""),
        capabilityId: z.string().nullable().catch(null),
        capabilityName: z.string().trim().max(200).default(""),
        code: z.array(Ref).max(20).default([]),
        rules: z
          .array(
            z.object({ statement: z.string().trim().min(1).max(1_000), code: Ref.default(null) }),
          )
          .max(200)
          .default([]),
        calls: z.array(z.string().trim().min(1).max(300)).max(40).default([]),
      }),
    )
    .max(200),
  contracts: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(300),
        target: z.string().trim().max(500).default(""),
        code: Ref.default(null),
        fields: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(200),
              type: z.string().trim().max(100).default(""),
              values: z.array(z.string().trim().max(200)).max(50).default([]),
              mapsFrom: z.string().trim().max(300).default(""),
            }),
          )
          .max(80)
          .default([]),
      }),
    )
    .max(200)
    .default([]),
});
export type LegacyAnswer = z.infer<typeof LegacyAnswer>;

export function legacyPrompt(input: {
  module: string;
  code: string;
  cut: boolean;
  capabilities: { id: string; label: string }[];
}): string {
  return [
    `Read the legacy module "${input.module}" below and record what it does.`,
    "",
    "Write:",
    '- "features": what the module does for its users, one entry per feature. For each: "name", "summary", "capabilityId" (the id of the capability below it belongs to, or null), "capabilityName" (a short capability name when none fits), "code" (where it lives: {"path", "line"}), "rules" and "calls".',
    '- "rules": every business rule the code enforces for that feature, as one plain sentence each a test could check (limits, thresholds, validations, calculations, eligibility, defaults, status changes), with "code": {"path", "line"} where it is enforced. Copy numbers and values exactly. Leave out plumbing such as logging.',
    '- "calls": the names of the contracts below that the feature uses.',
    '- "contracts": every call to another system (a service, queue, file or database another team owns): "name", "target" (the system and endpoint), "code": {"path", "line"}, and "fields" of the payload it sends: "name", "type", "values" (for an enum, every allowed value), "mapsFrom" (where the value comes from in this code).',
    "Paths are as given after === below, and lines are the numbers at the start of each line. Don't invent rules the code doesn't show.",
    "",
    'Answer as {"features": [{"name", "summary", "capabilityId", "capabilityName", "code": [{"path", "line"}], "rules": [{"statement", "code": {"path", "line"}}], "calls": ["..."]}], "contracts": [{"name", "target", "code": {"path", "line"}, "fields": [{"name", "type", "values": [], "mapsFrom"}]}]}.',
    "",
    "## Capabilities on the map",
    ...(input.capabilities.length
      ? input.capabilities.map((c) => `- ${c.id}: ${c.label}`)
      : ["(none yet: give capabilityName instead)"]),
    "",
    `## Code${input.cut ? " (the first part of the module only)" : ""}`,
    input.code,
  ].join("\n");
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const pad = (n: number, w: number) => String(n).padStart(w, "0");
const nextNumber = (ids: string[], prefix: string) =>
  ids.reduce((max, id) => {
    const n = id.startsWith(prefix) ? Number(id.slice(prefix.length)) : 0;
    return Number.isFinite(n) && n > max ? n : max;
  }, 0) + 1;

/**
 * Merge a scan into the module's inventory: features, rules and contracts keep their ids when
 * their name or statement matches; the person's treatment, epic link and rule changes stay; a
 * rule or feature the person decided on stays even if the scan no longer finds it.
 */
export function mergeLegacy(
  old: StudioLegacyModule | null,
  answer: LegacyAnswer,
  meta: { module: string; code: string; at: string; capabilityIds: Set<string> },
): StudioLegacyModule {
  const code = old?.code ?? meta.code;
  const featureIds = (old?.features ?? []).map((f) => f.id);
  const ruleIds = (old?.features ?? []).flatMap((f) => f.rules.map((r) => r.id));
  const contractIds = (old?.contracts ?? []).map((c) => c.id);
  const fPrefix = `LF-${code}-`;
  const rPrefix = `BR-${code}-`;
  const cPrefix = `CT-${code}-`;
  let nextF = nextNumber(featureIds, fPrefix);
  let nextR = nextNumber(ruleIds, rPrefix);
  let nextC = nextNumber(contractIds, cPrefix);

  const oldContracts = new Map((old?.contracts ?? []).map((c) => [norm(c.name), c]));
  const contracts: StudioContract[] = [];
  for (const c of answer.contracts) {
    if (contracts.some((x) => norm(x.name) === norm(c.name))) continue;
    const was = oldContracts.get(norm(c.name));
    contracts.push({ ...c, id: was?.id ?? `${cPrefix}${pad(nextC++, 2)}` });
  }
  const contractByName = new Map(contracts.map((c) => [norm(c.name), c.id]));

  const oldFeatures = new Map((old?.features ?? []).map((f) => [norm(f.name), f]));
  const seen = new Set<string>();
  const features: StudioLegacyFeature[] = [];
  for (const f of answer.features) {
    const k = norm(f.name);
    if (seen.has(k)) continue;
    seen.add(k);
    const was = oldFeatures.get(k);
    const oldRules = new Map((was?.rules ?? []).map((r) => [norm(r.statement), r]));
    const ruleSeen = new Set<string>();
    const rules: StudioLegacyRule[] = [];
    for (const r of f.rules) {
      const rk = norm(r.statement);
      if (ruleSeen.has(rk)) continue;
      ruleSeen.add(rk);
      const prev = oldRules.get(rk);
      rules.push(
        prev
          ? { ...prev, code: r.code ?? prev.code }
          : {
              id: `${rPrefix}${pad(nextR++, 3)}`,
              statement: r.statement,
              code: r.code,
              status: "keep",
              newStatement: null,
              reason: null,
            },
      );
    }
    for (const r of was?.rules ?? []) {
      if (r.status !== "keep" && !ruleSeen.has(norm(r.statement))) rules.push(r);
    }
    const suggested =
      f.capabilityId && meta.capabilityIds.has(f.capabilityId) ? f.capabilityId : null;
    features.push({
      id: was?.id ?? `${fPrefix}${pad(nextF++, 2)}`,
      name: f.name,
      summary: f.summary,
      capabilityId: was?.capabilityId ?? suggested,
      capabilityName: f.capabilityName,
      code: f.code.filter((c): c is NonNullable<typeof c> => c !== null),
      treatment: was?.treatment ?? null,
      epicId: was?.epicId ?? null,
      rules,
      contractIds: f.calls.flatMap((n) => contractByName.get(norm(n)) ?? []),
    });
  }
  for (const f of old?.features ?? []) {
    if (!seen.has(norm(f.name)) && (f.treatment || f.rules.some((r) => r.status !== "keep"))) {
      features.push(f);
    }
  }
  return { module: meta.module, code, scannedAt: meta.at, features, contracts };
}
