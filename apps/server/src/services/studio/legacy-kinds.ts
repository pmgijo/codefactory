import {
  isTestCode,
  isTestPath,
  type StudioLegacyFeature,
  type StudioLegacyModule,
  type StudioLegacyRule,
} from "@codefactory/contracts";

/**
 * What kind of thing each part of the old app is, so the compare only weighs what the product
 * does for its users. A test module (a folder of tests, mocks or fixtures) and a test-like
 * feature are not product: they are taken off the capabilities they were matched to and never
 * compared. Each rule of a feature is tagged with a kind, and only business rules (limits,
 * validations, calculations, eligibility, statuses and what they mean) go into the compare; how a
 * screen looks and how the code runs (logging, caching, retries, wiring) are left out. A rule is
 * business unless its wording plainly says otherwise, so no real rule is dropped by a guess.
 */

export type RuleKind = "business" | "screen" | "technical" | "test";

const TEST_MODULE =
  /(^|[/_.-])(tests?|specs?|e2e|mocks?|fixtures?|stubs?|fakes?|testing|testutils?|test-?utils?|test-?data|sample-?data)([/_.-]|$)/i;

/** A module of the old app that holds only tests, mocks or fixtures, by its folder's name. */
export function isTestModule(module: string): boolean {
  return TEST_MODULE.test(module) || isTestPath(module);
}

/** Whether an old feature is no product feature: it lives in a test module or is test code. */
export function isNonProduct(
  mod: Pick<StudioLegacyModule, "module">,
  feature: Partial<Pick<StudioLegacyFeature, "name" | "code">>,
): boolean {
  return isTestModule(mod.module) || isTestCode(feature);
}

/** Words that make a rule about the business, whatever else it mentions. */
const BUSINESS =
  /\b(must|required|mandatory|only if|only when|unless|limit|maximum|minimum|max|min|at least|at most|more than|less than|greater|exceed|threshold|eligib|allow|reject|decline|approve|block|calculat|rate|fee|amount|total|balance|price|interest|tax|discount|status|state|valid|invalid|default|expire|due|age|days?|months?|years?|percent|%)\b/i;
const SCREEN =
  /\b(colou?r|font|css|style|styled|icon|tooltip|placeholder|bold|italic|align|padding|margin|width|height|pixel|px|layout|theme|animation|spinner|hover|tab order|focus ring)\b/i;
const TECHNICAL =
  /\b(log(s|ged|ging)?|logger|cach(e|ed|ing)|retr(y|ies|ied)|timeout|thread|connection pool|dependency injection|inject(ed|ion)?|bean|singleton|serializ|deserializ|stack trace|debug|metrics?|telemetry|trace|transaction manager|orm|hibernate|mapper class)\b/i;

/** The kind of one old rule: test when its code is a test, else by what its statement says. */
export function ruleKind(rule: Pick<StudioLegacyRule, "statement" | "code">): RuleKind {
  if (rule.code && isTestPath(rule.code.path)) return "test";
  const s = rule.statement;
  if (BUSINESS.test(s)) return "business";
  if (SCREEN.test(s)) return "screen";
  if (TECHNICAL.test(s)) return "technical";
  return "business";
}

/** Every rule of the old app with its kind, by the rule's id; a non-product feature's are test. */
export function tagRuleKinds(inventory: StudioLegacyModule[]): Map<string, RuleKind> {
  const out = new Map<string, RuleKind>();
  for (const mod of inventory)
    for (const f of mod.features) {
      const off = isNonProduct(mod, f);
      for (const r of f.rules) out.set(r.id, off ? "test" : ruleKind(r));
    }
  return out;
}

/** The rules of a feature the compare weighs: business ones (and any not tagged yet). */
export function businessRules(
  rules: StudioLegacyRule[],
  kinds: Map<string, RuleKind>,
): StudioLegacyRule[] {
  return rules.filter((r) => (kinds.get(r.id) ?? "business") === "business");
}

/**
 * The modules whose non-product features were still matched to a capability, with those features
 * taken off it (and off any suggestion). A feature the person carried over themselves keeps its
 * place. Only the modules that changed are answered, for the caller to write.
 */
export function unmapNonProduct(inventory: StudioLegacyModule[]): StudioLegacyModule[] {
  const changed: StudioLegacyModule[] = [];
  for (const mod of inventory) {
    let touched = false;
    const features = mod.features.map((f) => {
      if (f.treatment === "carry" || !isNonProduct(mod, f)) return f;
      if (!f.capabilityId && !f.suggestedCapabilityId) return f;
      touched = true;
      return { ...f, capabilityId: null, suggestedCapabilityId: null };
    });
    if (touched) changed.push({ ...mod, features });
  }
  return changed;
}
