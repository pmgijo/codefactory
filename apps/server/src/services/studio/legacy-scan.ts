import {
  type StudioContract,
  type StudioLegacyFeature,
  type StudioLegacyModule,
  type StudioLegacyRule,
  StudioRuleKind,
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
            z.object({
              statement: z.string().trim().min(1).max(1_000),
              kind: StudioRuleKind.nullable().catch(null).default(null),
              code: Ref.default(null),
            }),
          )
          .max(200)
          .default([]),
        calls: z.array(z.string().trim().min(1).max(300)).max(40).default([]),
        steps: z.array(z.string().trim().min(1).max(300)).max(20).catch([]).default([]),
      }),
    )
    .max(200),
  contracts: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(300),
        target: z.string().trim().max(500).default(""),
        system: z.string().trim().max(200).catch("").default(""),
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

export function legacyPrompt(code: string): string {
  return [
    "Below is part of an old application's code. Record what it does, so its new version can be checked against it point by point.",
    "",
    '- "features": what it does for its users. For each: "name", "summary", "code" (where it lives: {"path", "line"}), "rules", "steps" and "calls".',
    '- "rules": every business rule the code enforces for it (limits, thresholds, validations, calculations, eligibility, defaults, status changes, and what each value of a status or type means), one plain sentence each that a test could check, with "code": {"path", "line"}. Copy numbers and values exactly. Write each as what the business requires, in plain words (for example "decline when the debt ratio is over 6"), not how the code does it. Give each a "kind": "policy" (a decision, limit, eligibility or compliance rule), "calculation", "validation" (a check on what a person enters that the business requires), "ux" (how the old screens look, order or behave) or "technical" (plumbing: formatting, null checks, framework or storage detail). Leave out a rule that is only technical plumbing, and anything read from a test, a mock or fixture, an environment or config file, or a service definition (WSDL, XSD): those say how the old app was tested or wired, not what the business requires.',
    '- "steps": how a person reaches it and goes through it, screen by screen, when the code shows it: menus, links, redirects, what comes next.',
    '- "calls": the names of the contracts it uses.',
    '- "contracts": every call to another system (a service, a queue, a file it exchanges): "name", "system" (the other system\'s name), "target" (method and path, or queue), "code", and "fields", the payload exactly as it leaves this app: "name", "type", "values" (every value it can send, for a fixed set, copied exactly), "mapsFrom" (where the value comes from). Its own database is not another system.',
    "Only what the code shows. Paths are as given after ###, and line numbers come before each |.",
    "",
    'Answer as {"features": [{"name", "summary", "code": [{"path", "line"}], "rules": [{"statement", "kind", "code": {"path", "line"}}], "steps": ["..."], "calls": ["..."]}], "contracts": [{"name", "system", "target", "code": {"path", "line"}, "fields": [{"name", "type", "values": [], "mapsFrom"}]}]}.',
    "",
    "## Code",
    code,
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
  // A rule's kind, by its wording, anywhere in the module: a rule that moved to another feature,
  // or whose feature the read named again differently, keeps the kind it was given.
  const oldKinds = new Map(
    (old?.features ?? []).flatMap((f) =>
      f.rules.flatMap((r) => (r.kind ? [[norm(r.statement), r.kind] as const] : [])),
    ),
  );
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
          ? { ...prev, code: r.code ?? prev.code, kind: prev.kind ?? r.kind }
          : {
              id: `${rPrefix}${pad(nextR++, 3)}`,
              statement: r.statement,
              code: r.code,
              status: "keep",
              newStatement: null,
              reason: null,
              kind: oldKinds.get(rk) ?? r.kind,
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
      retireReason: was?.retireReason ?? null,
      scope: was?.scope ?? null,
      epicId: was?.epicId ?? null,
      suggestedCapabilityId: was?.suggestedCapabilityId ?? null,
      homeCheck: was?.homeCheck ?? null,
      rules,
      steps: f.steps,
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
