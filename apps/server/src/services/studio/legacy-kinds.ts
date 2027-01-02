import {
  expectedToChange,
  isNonProduct,
  isTestPath,
  type StudioLegacyModule,
  type StudioLegacyRule,
  StudioRuleKind,
} from "@codefactory/contracts";
import { z } from "zod";
import { askJson, eachLimited } from "./ask";
import { readInventory, writeModule } from "./legacy-files";
import { upTo } from "./lenient";
import { isConfigPath } from "./parity-evidence";
import type { StudioService } from "./studio-service";

export { isNonProduct, isTestModule } from "@codefactory/contracts";

/**
 * What kind of thing each part of the old app is, so the compare only weighs what the product
 * does for its users. What is no product (`isNonProduct` in the contracts) is taken off the
 * capabilities it was matched to and never compared. Each live rule gets a kind (`StudioRuleKind`),
 * stored on the rule, so the compare, the trace and the handoff all read it: first by its place
 * and wording, at no cost (code in tests, mocks, config or service definitions, and statements
 * about how the old code holds its state, are technical), then by an agent for the rest, in
 * batches. A kind a scan or the person already gave is never asked again. Rules of the kinds
 * expected to change (ux, technical) are left out of the compare.
 */

/** Code that shows how the old app was tested or wired: mocks, samples, service definitions. */
export const NOISE_PATH = /(^|[/\\._-])(mock|stub|fake|fixture|sample)|\.(wsdl|xsd)$|environment/i;

export const isNoisePath = (path: string | null | undefined): boolean =>
  !!path && (isTestPath(path) || isConfigPath(path) || NOISE_PATH.test(path));

/** Statements about how the old code holds its state or wires itself, not what it requires. */
export const IMPLEMENTATION_DETAIL = [
  /\bdefaults? to (false|true|null|undefined|empty)\b/i,
  /\b(flag|_[a-z]\w*)\b[^.]{0,60}\b(starts?|initiali[sz]ed|is set) (as|to) (false|true|null)\b/i,
  /^calling \w+ (sets|marks|adds|enables|disables) /i,
  /\b(is|are) (not )?(allowed|accepted|permitted) by default\b/i,
  /\b(instead of (an )?assign(ment)?|no-op|is never (read|used)|dead code)\b/i,
  /\bare produced from the [\w, ]+ flags\b/i,
];

export const isImplementationDetail = (statement: string): boolean =>
  IMPLEMENTATION_DETAIL.some((re) => re.test(statement));

/** Rules sent to the agent in one call, and calls at once. */
const BATCH = 60;
const LANES = 3;

const Kinds = z.object({
  items: upTo(
    z.object({ n: z.coerce.number(), kind: StudioRuleKind.nullable().catch(null) }),
    BATCH * 2,
  ),
});

const SYSTEM =
  "You sort the business rules of an old application by what they are about. Answer with one JSON object and nothing else.";

/** Live rules (of live product features) that have no kind yet. */
export function untaggedRules(modules: StudioLegacyModule[]): number {
  let n = 0;
  for (const m of modules)
    for (const f of m.features) {
      if (f.treatment === "retire" || isNonProduct(m.module, f)) continue;
      for (const r of f.rules) if (r.status !== "retired" && !r.kind) n += 1;
    }
  return n;
}

/** How far sorting the rules has got: batches answered and saved, of all to ask. */
export type KindsProgress = { done: number; total: number };

/**
 * Write kinds onto the modules as they are on disk now, rule by rule: read, change and write in
 * one go with no wait between, so two batches (or the person's changes) never write stale copies
 * over each other. A business kind never replaces a kind already there; ux or technical corrects
 * one.
 */
function writeKinds(projectPath: string, kinds: Map<string, StudioRuleKind>) {
  if (kinds.size === 0) return;
  for (const m of readInventory(projectPath)) {
    let moved = false;
    const features = m.features.map((f) => ({
      ...f,
      rules: f.rules.map((r) => {
        const kind = kinds.get(`${m.module}|${f.id}|${r.id}`);
        if (!kind || kind === r.kind || (r.kind && !expectedToChange(kind))) return r;
        moved = true;
        return { ...r, kind };
      }),
    }));
    if (moved) writeModule(projectPath, { ...m, features });
  }
}

/**
 * Give each live rule with no kind its kind, and store it on the rule. By path first, at no cost:
 * a live rule not already ux or technical whose code is a test, mock, config or service definition,
 * or whose statement is an implementation detail, is technical (this corrects a business kind given
 * to such a rule); those are saved before any agent is asked. The rest go to an agent, `BATCH`
 * rules a call, `LANES` calls at once, and each batch's kinds are saved as soon as it answers, so a
 * stop keeps them and a run after it asks only what is left. Only features on `capabilityIds`
 * when given. `onProgress` hears {done: 0, total} before the first call, then each finished batch
 * ({total: 0} when nothing is asked). Answers how many rules changed.
 */
export async function tagRuleKinds(
  studio: StudioService,
  projectId: string,
  projectPath: string,
  capabilityIds?: Set<string>,
  onProgress?: (p: KindsProgress) => void,
): Promise<number> {
  const modules = readInventory(projectPath);
  let changed = 0;
  const free = new Map<string, StudioRuleKind>();
  const open: { key: string; rule: StudioLegacyRule }[] = [];
  for (const m of modules)
    for (const f of m.features) {
      if (f.treatment === "retire" || isNonProduct(m.module, f)) continue;
      if (capabilityIds && !(f.capabilityId && capabilityIds.has(f.capabilityId))) continue;
      for (const r of f.rules) {
        if (r.status === "retired") continue;
        const key = `${m.module}|${f.id}|${r.id}`;
        const plumbing = isNoisePath(r.code?.path) || isImplementationDetail(r.statement);
        if (!expectedToChange(r.kind) && plumbing) free.set(key, "technical");
        else if (!r.kind) open.push({ key, rule: r });
      }
    }
  writeKinds(projectPath, free);
  changed += free.size;
  const batches: (typeof open)[] = [];
  for (let i = 0; i < open.length; i += BATCH) batches.push(open.slice(i, i + BATCH));
  let done = 0;
  onProgress?.({ done: 0, total: batches.length });
  await eachLimited(batches, LANES, async (batch) => {
    const asked = await askJson(
      studio,
      projectId,
      "studio.legacy.look",
      SYSTEM,
      [
        "The new version of this application modernises the experience, so what matters is the business outcome. For each numbered rule answer one kind:",
        '- "policy": a decision, limit, threshold, eligibility or compliance rule the business requires',
        '- "calculation": how an amount, rate, score or date is worked out',
        '- "validation": a check on what a person enters, that the business requires',
        '- "ux": how the old screens look, are ordered or behave (layout, steps, menus, labels, navigation)',
        '- "technical": plumbing with no business meaning (formatting, null checks, framework, storage or transport detail), and how the old code held its state (a flag and what it starts as, what calling a method sets, internal variables)',
        "When unsure between a business kind and ux or technical, choose the business kind: a rule must never be left out by mistake.",
        "",
        'Answer as {"items": [{"n", "kind"}]}.',
        "",
        ...batch.map((b, n) => `${n}. ${b.rule.newStatement ?? b.rule.statement}`),
      ].join("\n"),
      Kinds,
      { reuse: true },
    );
    if (asked.ok) {
      const kinds = new Map<string, StudioRuleKind>();
      for (const a of asked.data.items) {
        const b = batch[a.n];
        if (b && a.kind && !kinds.has(b.key)) kinds.set(b.key, a.kind);
      }
      // Saved now, so a stop or a restart keeps this batch.
      writeKinds(projectPath, kinds);
      changed += kinds.size;
    }
    done += 1;
    onProgress?.({ done, total: batches.length });
  });
  return changed;
}

/** The rules of a feature the compare weighs: all but those expected to change (ux, technical). */
export function businessRules(rules: StudioLegacyRule[]): StudioLegacyRule[] {
  return rules.filter((r) => !expectedToChange(r.kind));
}

/**
 * Take the non-product features still matched to a capability off it (and off any suggestion),
 * and write their modules back. A feature the person carried over themselves keeps its place.
 * Answers how many features changed.
 */
export function unmapNonProduct(projectPath: string): number {
  let n = 0;
  for (const mod of readInventory(projectPath)) {
    let touched = false;
    const features = mod.features.map((f) => {
      if (f.treatment === "carry" || !isNonProduct(mod.module, f)) return f;
      if (!f.capabilityId && !f.suggestedCapabilityId) return f;
      touched = true;
      n += 1;
      return { ...f, capabilityId: null, suggestedCapabilityId: null };
    });
    if (touched) writeModule(projectPath, { ...mod, features });
  }
  return n;
}
