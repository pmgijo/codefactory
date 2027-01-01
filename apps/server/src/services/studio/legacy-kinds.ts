import {
  expectedToChange,
  isNonProduct,
  isTestPath,
  type StudioLegacyModule,
  type StudioLegacyRule,
  type StudioRuleKind,
} from "@codefactory/contracts";

export { isNonProduct, isTestModule } from "@codefactory/contracts";

/**
 * What kind of thing each part of the old app is, so the compare only weighs what the product
 * does for its users. What is no product (`isNonProduct` in the contracts: test modules, build and
 * script modules, test-like features) is taken off the capabilities it was matched to and never
 * compared. Each rule is tagged with its kind (`StudioRuleKind`), written onto the rule in the
 * inventory so the trace and the handoff read it too. Business rules (policy, calculation,
 * validation) are compared; rules about the old screens (ux) or the plumbing (technical) are
 * expected to change and are left out. A rule is business unless its wording or its place plainly
 * says otherwise, so no real rule is dropped by a guess. Kinds come from patterns, not an agent:
 * they are the same on every run and cost nothing, and a kind once written stays.
 */

/** Words that make a rule about the business, whatever else it mentions. */
const BUSINESS =
  /\b(must|required|mandatory|only if|only when|unless|limit|maximum|minimum|max|min|at least|at most|more than|less than|greater|exceed|threshold|eligib|allow|reject|decline|approve|block|calculat|rate|fee|amount|total|balance|price|interest|tax|discount|status|state|valid|invalid|default|expire|due|age|days?|months?|years?|percent|%)\b/i;
const CALCULATION =
  /\b(calculat\w*|computed?|rate|rates|fee|fees|amount|total|sum|balance|price|interest|tax|discount|percent|round(ed|ing)?|formula|multipl\w*|divid\w*)\b|%/i;
const VALIDATION =
  /\b(valid\w*|invalid|required|mandatory|format|digits?|at least|at most|reject\w*|length|characters?|not (be )?empty|blank|missing)\b/i;
const SCREEN =
  /\b(colou?r|font|css|style|styled|icon|tooltip|placeholder|bold|italic|align|padding|margin|width|height|pixel|px|layout|theme|animation|spinner|hover|tab order|focus ring)\b/i;
const TECHNICAL =
  /\b(log(s|ged|ging)?|logger|cach(e|ed|ing)|retr(y|ies|ied)|timeout|thread|connection pool|dependency injection|inject(ed|ion)?|bean|singleton|serializ|deserializ|stack trace|debug|metrics?|telemetry|trace|transaction manager|orm|hibernate|mapper class)\b/i;

/** Code that isn't the app's own: built, minified, vendored, generated, or a migration's SQL. */
export const NOISE_PATH =
  /(^|\/)(dist|build|out|target|vendor|vendors|node_modules|bower_components|generated|gen|third[-_]?party|lib\/ext)\/|\.(min|bundle)\.[a-z]+$|\.map$/i;

/** A rule found in code that isn't the app's own, which says nothing about the product. */
export const isNoisePath = (path: string) => NOISE_PATH.test(path);

/**
 * A statement about how the old code is built rather than what it does for people: the classes,
 * methods, variables, tables or libraries it uses.
 */
export const IMPLEMENTATION_DETAIL =
  /\b(uses? an? (hash ?map|array|list|map|dictionary|singleton|factory|helper|util\w*)|(class|method|function|variable|constructor|interface|enum class|stored procedure|table|column|sql|query|jquery|ajax|dom|callback|promise|annotation|servlet|jsp) (is |are )?(called|named|declared|defined|used|invoked)|is (declared|defined|instantiated|initiali[sz]ed|imported|injected)|calls? (the )?\w+\(\))/i;

export const isImplementationDetail = (statement: string) => IMPLEMENTATION_DETAIL.test(statement);

/**
 * The kind of one old rule: technical when its code is a test or isn't the app's own, or it only
 * says how the old code is built; else by what its statement says.
 */
export function ruleKind(rule: Pick<StudioLegacyRule, "statement" | "code">): StudioRuleKind {
  if (rule.code && (isTestPath(rule.code.path) || isNoisePath(rule.code.path))) return "technical";
  const s = rule.statement;
  if (isImplementationDetail(s)) return "technical";
  if (!BUSINESS.test(s)) {
    if (SCREEN.test(s)) return "ux";
    if (TECHNICAL.test(s)) return "technical";
  }
  if (CALCULATION.test(s)) return "calculation";
  if (VALIDATION.test(s)) return "validation";
  return "policy";
}

/**
 * The modules with a kind written onto each rule that had none (a kind already there stays); a
 * non-product feature's rules are technical. Only the modules that changed are answered, for the
 * caller to write.
 */
export function tagRuleKinds(inventory: StudioLegacyModule[]): StudioLegacyModule[] {
  const changed: StudioLegacyModule[] = [];
  for (const mod of inventory) {
    let touched = false;
    const features = mod.features.map((f) => {
      if (f.rules.every((r) => r.kind)) return f;
      touched = true;
      const off = isNonProduct(mod.module, f);
      return {
        ...f,
        rules: f.rules.map((r) =>
          r.kind ? r : { ...r, kind: off ? ("technical" as const) : ruleKind(r) },
        ),
      };
    });
    if (touched) changed.push({ ...mod, features });
  }
  return changed;
}

/** The rules of a feature the compare weighs: all but those expected to change (ux, technical). */
export function businessRules(rules: StudioLegacyRule[]): StudioLegacyRule[] {
  return rules.filter((r) => !expectedToChange(r.kind));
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
      if (f.treatment === "carry" || !isNonProduct(mod.module, f)) return f;
      if (!f.capabilityId && !f.suggestedCapabilityId) return f;
      touched = true;
      return { ...f, capabilityId: null, suggestedCapabilityId: null };
    });
    if (touched) changed.push({ ...mod, features });
  }
  return changed;
}
