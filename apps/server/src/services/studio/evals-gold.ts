import {
  GOLD_FEATURES,
  GOLD_RULES_PER_FEATURE,
  type GoldCandidate,
  type GoldItem,
  type GoldVerdict,
  replacedCall,
  replacedContracts,
  type StudioLegacyModule,
} from "@codefactory/contracts";
import { z } from "zod";
import type { GoldPort } from "../evals/gold-store";
import { askJson } from "./ask";
import { type CodeSnippet, searchCodeWide, unitsOf, wordsOf } from "./code-index";
import { around, proofOnly } from "./evals-audit";
import { legacyRoot, readInventory } from "./legacy-files";
import { legacyByCapability } from "./parity-answer";
import { isProofPath } from "./parity-evidence";
import type { StudioService } from "./studio-service";

/**
 * Product Studio's part of the ground truth: the capabilities to pick from, a draft verdict per
 * rule of about ten of their features (old file and line, new file and line, code only), and what
 * the latest compare says of each, for scoring. Drafts run on Studio's checking model.
 */

const JOB = "studio.eval.gold";
const SYSTEM =
  "You draft the true verdicts of an old app's business rules against its new version, from both apps' real code, for a person to review. Answer with one JSON object and nothing else.";
const SNIPPETS = 12;

const Draft = z.object({
  rules: z
    .array(
      z.object({
        ruleId: z.string().catch(""),
        verdict: z
          .enum(["matches", "different", "missing", "replaced", "only-new"])
          .nullable()
          .catch(null),
        oldAt: z.string().nullable().catch(null),
        newAt: z.string().nullable().catch(null),
        why: z.string().catch(""),
      }),
    )
    .catch([]),
});

type Feature = { mod: StudioLegacyModule; feature: StudioLegacyModule["features"][number] };

export function studioGold(studio: StudioService): GoldPort {
  const setup = (projectId: string) => {
    const doc = studio.doc(projectId);
    const project = studio.deps.project(projectId).path;
    const byCap = legacyByCapability(readInventory(project));
    return { doc, project, byCap };
  };
  return {
    candidates(projectId) {
      const { doc, byCap } = setup(projectId);
      const compared = new Set(
        doc.parity.filter((p) => p.status === "done").map((p) => p.capabilityId),
      );
      const list: GoldCandidate[] = doc.domains.flatMap((d) =>
        d.capabilities.flatMap((c) => {
          const features = byCap.get(c.id) ?? [];
          if (features.length === 0) return [];
          const rules = features.reduce((n, f) => n + live(f).length, 0);
          return [
            {
              capabilityId: c.id,
              name: c.name,
              area: d.name,
              built: c.state,
              features: features.length,
              rules,
              suggested: false,
            },
          ];
        }),
      );
      // The suggested mix: of each of built, in between and missing, the compared one with most
      // rules (compared first, so the score has something to line up against).
      for (const built of ["built", "partial", "missing"] as const) {
        const best = list
          .filter((c) => c.built === built && c.rules > 0)
          .sort(
            (a, b) =>
              Number(compared.has(b.capabilityId)) - Number(compared.has(a.capabilityId)) ||
              b.rules - a.rules,
          )[0];
        if (best) best.suggested = true;
      }
      const rank = { built: 0, partial: 1, missing: 2 };
      return list.sort(
        (a, b) =>
          Number(b.suggested) - Number(a.suggested) ||
          rank[a.built] - rank[b.built] ||
          b.rules - a.rules,
      );
    },

    async draft(projectId, capabilityIds, progress) {
      const { doc, project, byCap } = setup(projectId);
      const source = doc.sources.find((s) => s.kind === "legacy");
      if (!source) throw new Error("Add the old app first");
      const old = legacyRoot(project, source.path);
      const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
      const names = new Map(
        doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name] as const)),
      );
      const picked = pickFeatures(capabilityIds.map((id) => [id, byCap.get(id) ?? []] as const));
      const items: GoldItem[] = [];
      let done = 0;
      for (const { capabilityId, f } of picked) {
        progress(`Drafting ${f.feature.name}: feature ${done + 1} of ${picked.length}`);
        const rules = spread(live(f), GOLD_RULES_PER_FEATURE);
        const capability = names.get(capabilityId) ?? capabilityId;
        await new Promise<void>((resolve) => setImmediate(resolve));
        const terms = [
          ...f.feature.name.toLowerCase().split(/\W+/),
          ...wordsOf(rules.map((r) => r.statement).join(" "), 14),
        ].filter((t, i, all) => t.length > 3 && all.indexOf(t) === i);
        const found: CodeSnippet[] = [
          ...rules.flatMap((r) =>
            r.code && isProofPath(r.code.path) ? around(old, r.code, "old") : [],
          ),
          ...f.feature.code
            .filter((c) => isProofPath(c.path))
            .slice(0, 2)
            .flatMap((c) => around(old, c, "old")),
          ...proofOnly(await searchCodeWide(old, [], terms))
            .slice(0, SNIPPETS / 2)
            .map((s) => ({ ...s, at: `old:${s.at}` })),
          ...proofOnly(await searchCodeWide(project, units, terms))
            .slice(0, SNIPPETS)
            .map((s) => ({ ...s, at: `new:${s.at}` })),
        ].filter((s, i, all) => all.findIndex((x) => x.at === s.at) === i);
        const asked = await askJson(
          studio,
          projectId,
          JOB,
          SYSTEM,
          [
            `An old app is being replaced by a new one. For "${capability}" › "${f.feature.name}", draft the true verdict of each old rule below against the new app, going only by the code shown (searches of every app and module of both).`,
            '"verdict": "matches" (the new app does it with the same outcome), "different" (it does it with another outcome), "missing" (it doesn\'t do it), "replaced" (the new app does the job another way by design, such as another service or flow, so nothing is to carry over), or null when the code shown can\'t settle it.',
            '"oldAt" and "newAt": "path:line" where each app does it, from the places below (without the old: or new: in front), or null. Only code counts: never a config file (such as .properties or .yml), a folder or a test. "why": one plain sentence a product person understands, no code or file names.',
            "",
            'Answer as {"rules": [{"ruleId", "verdict", "oldAt", "newAt", "why"}]}, one for each rule.',
            "",
            "## The old rules",
            ...rules.map(
              (r) =>
                `- ${r.id}: ${r.status === "changed" && r.newStatement ? r.newStatement : r.statement}`,
            ),
            "",
            "## Code (old: is the old app, new: the new app)",
            ...(found.length ? found.map((s) => `${s.at}\n${s.text}`) : ["(no code found)"]),
          ].join("\n"),
          Draft,
          { reuse: true },
        );
        const answers = asked.ok ? asked.data.rules : [];
        const known = (side: "new" | "old", at: string | null) => {
          const path = at?.trim().replace(/:\d+$/, "");
          return path && isProofPath(path) && found.some((s) => s.at.startsWith(`${side}:${path}:`))
            ? (at?.trim().slice(0, 500) ?? null)
            : null;
        };
        for (const r of rules) {
          const a = answers.find((x) => x.ruleId.trim() === r.id);
          const oldAt = known("old", a?.oldAt ?? null);
          const newAt = known("new", a?.newAt ?? null);
          // A verdict with no code file behind it is left for the person.
          const draft = a?.verdict && (oldAt || newAt) ? a.verdict : null;
          items.push({
            id: `${capabilityId}|${r.id}`.slice(0, 200),
            capabilityId,
            capability,
            feature: f.feature.name,
            ruleId: r.id,
            subject: (r.status === "changed" && r.newStatement
              ? r.newStatement
              : r.statement
            ).slice(0, 1_000),
            draft,
            oldAt,
            newAt,
            why: asked.ok
              ? (a?.why ?? "").replace(/\s+/g, " ").trim().slice(0, 600) ||
                (draft ? "" : "The code shown couldn't settle it.")
              : `The agent couldn't draft this one: ${asked.error}`.slice(0, 600),
            review: null,
            truth: null,
            truthOldAt: null,
            truthNewAt: null,
            note: "",
            reviewedAt: null,
          });
        }
        done += 1;
      }
      return items;
    },

    answers(projectId, items) {
      const doc = studio.doc(projectId);
      const out = new Map<string, GoldVerdict | null>();
      for (const g of items) {
        const p = doc.parity.find((x) => x.capabilityId === g.capabilityId);
        if (p?.status !== "done" || !g.ruleId) {
          out.set(g.id, null);
          continue;
        }
        const replaced = replacedContracts(p.items, doc.sameSystems);
        const point = p.items.find((i) => i.ruleId === g.ruleId);
        out.set(
          g.id,
          point
            ? point.unsure
              ? null
              : replacedCall(point, replaced)
                ? "replaced"
                : point.result
            : p.same.includes(g.ruleId)
              ? "matches"
              : null,
        );
      }
      return out;
    },
  };
}

const live = (f: Feature) => f.feature.rules.filter((r) => r.status !== "retired");

/** About `GOLD_FEATURES` features, taken in turn from each capability, most rules first. */
export function pickFeatures(
  caps: readonly (readonly [string, Feature[]])[],
): { capabilityId: string; f: Feature }[] {
  const queues = caps.map(([id, fs]) => ({
    id,
    left: [...fs].filter((f) => live(f).length > 0).sort((a, b) => live(b).length - live(a).length),
  }));
  const out: { capabilityId: string; f: Feature }[] = [];
  while (out.length < GOLD_FEATURES && queues.some((q) => q.left.length > 0))
    for (const q of queues) {
      const f = q.left.shift();
      if (f && out.length < GOLD_FEATURES) out.push({ capabilityId: q.id, f });
    }
  return out;
}

/** `n` items spread over the list, so a feature's later rules are drafted too. */
function spread<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list;
  return Array.from({ length: n }, (_, k) => list[Math.floor((k * list.length) / n)] as T);
}
