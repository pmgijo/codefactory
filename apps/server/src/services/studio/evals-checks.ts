import { join } from "node:path";
import {
  type EvalSample,
  isTestCode,
  type StudioCapability,
  type StudioCodeRef,
  type StudioDoc,
  type StudioLegacyFeature,
} from "@codefactory/contracts";
import { z } from "zod";
import type { EvalCheck, EvalItem } from "../evals/evals-service";
import { askJson } from "./ask";
import {
  type CodeSnippet,
  type CodeUnit,
  searchCodeAsync,
  searchTerms,
  unitsOf,
  wordsOf,
} from "./code-index";
import { auditAdvice, auditCheck } from "./evals-audit";
import { stepChecks } from "./evals-steps";
import { legacyRoot, readInventory } from "./legacy-files";
import { upTo } from "./lenient";
import { readText } from "./material";
import type { StudioService } from "./studio-service";

/**
 * Product Studio's evals: tags, placing, compare and gaps. Each samples saved results and checks
 * them again against the real code: a plain search first, and an agent reads only what it found.
 * Read-only, and the prompts are their own jobs, so no saved read or answer changes.
 */

const Judged = z.object({
  verdict: z.enum(["right", "wrong", "unsure"]).catch("unsure"),
  why: z.string().catch(""),
});

const SYSTEM =
  "You check one result of an earlier agent step against the real code, as an independent reviewer. Answer with one JSON object and nothing else.";

const RESULT_WORDS: Record<string, string> = {
  matches: "does the same",
  different: "does it differently",
  missing: "doesn't do it",
  "only-new": "does something only the new app does",
};

/** Snippets shown to the judge at most, from every search together. */
const MAX_SNIPPETS = 16;

type Judgement = Awaited<ReturnType<EvalItem["judge"]>>;

export function studioEvalChecks(studio: StudioService, projectId: string): EvalCheck[] {
  const ctx = () => {
    const doc = studio.doc(projectId);
    const project = studio.deps.project(projectId).path;
    const source = doc.sources.find((s) => s.kind === "legacy");
    let root: string | null = null;
    try {
      root = source ? legacyRoot(project, source.path) : null;
    } catch {
      root = null;
    }
    const units = unitsOf(doc.appProfiles.filter((p) => p.status === "done"));
    return { doc, project, root, units };
  };
  /**
   * Ask the judge with the evidence the searches found. Each search runs in turn, and the next one
   * (other words) only while too little was found. An unsure answer says whether nothing was
   * found (a search to improve) or the code can't settle it (one for a person).
   */
  const judge =
    (
      job: string,
      question: string,
      searches: (() => CodeSnippet[] | Promise<CodeSnippet[]>)[],
      context: string[] = [],
    ) =>
    async (): Promise<Judgement> => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const found: CodeSnippet[] = [];
      const seen = new Set<string>();
      for (const search of searches) {
        if (found.length >= 6) break;
        for (const s of await search()) {
          if (seen.has(s.at) || found.length >= MAX_SNIPPETS) continue;
          seen.add(s.at);
          found.push(s);
        }
      }
      const asked = await askJson(
        studio,
        projectId,
        job,
        SYSTEM,
        [
          question,
          ...(context.length > 0 ? ["", ...context] : []),
          "",
          'Answer "right" when the code below supports the result, "wrong" when it shows otherwise, and "unsure" only when what is shown can\'t settle it either way. Weigh what the code and the context make likely; you needn\'t see every line to judge.',
          '"why" is one plain sentence a product person understands: what the code shows. No code, file names, paths or identifiers in it.',
          "",
          'Answer as {"verdict", "why"}.',
          "",
          "## Code",
          ...(found.length > 0
            ? found.map((s) => `${s.at}\n${s.text}`)
            : ["(the searches found nothing)"]),
        ].join("\n"),
        Judged,
        { reuse: true },
      );
      if (!asked.ok) return null;
      const verdict = asked.data.verdict;
      return {
        verdict,
        why: plain(asked.data.why),
        unsure: verdict !== "unsure" ? null : found.length === 0 ? "no-code" : "not-settled",
      };
    };
  const capName = (doc: StudioDoc) =>
    new Map(
      doc.domains.flatMap((d) =>
        d.capabilities.map((c) => [c.id, { area: d.name, cap: c }] as const),
      ),
    );
  const capTerms = (doc: StudioDoc, cap: StudioCapability) =>
    searchTerms(
      cap,
      doc.evidence.filter((e) => e.capabilityId === cap.id || cap.evidence.includes(e.id)),
    );

  const tags: EvalCheck = {
    id: "tags",
    label: "Discovery · Tags",
    about: "Whether old features are tagged with the right product and journey.",
    sample: (_id, again, fresh) => {
      const { doc, project, root } = ctx();
      if (!root) return "Add the old app first.";
      const inventory = readInventory(project);
      const features = inventory.flatMap((m) =>
        m.features
          .filter((f) => f.scope && !f.scope.confirmed && !isTestCode(f))
          .map((f) => ({ m, f })),
      );
      if (features.length === 0) return "No agent tags saved yet.";
      // The old app's modules as search units, so callers are looked for where they are likely.
      const oldUnits: CodeUnit[] = inventory.map((m) => ({
        module: m.module,
        about: m.features.map((f) => f.name).join(" "),
      }));
      const tagOf = (s: StudioLegacyFeature["scope"]) =>
        s?.shared
          ? "shared by every product"
          : `${s?.product || "no product"} › ${s?.journey || "no journey"}`;
      const known = [
        ...new Set(
          inventory.flatMap((m) =>
            m.features.flatMap((f) =>
              f.scope?.product
                ? [`${f.scope.product}${f.scope.journey ? ` › ${f.scope.journey}` : ""}`]
                : [],
            ),
          ),
        ),
      ].slice(0, 30);
      return pick(features, ({ f }) => `tags:${f.id}`, again, fresh).map(({ m, f }) => {
        const tag = tagOf(f.scope);
        const siblings = m.features
          .filter((x) => x.id !== f.id)
          .slice(0, 12)
          .map((x) => `- ${x.name}: ${tagOf(x.scope)}`);
        // Who uses it: the screens and routes that name its files.
        const names = f.code
          .map((r) => (r.path.split("/").pop() ?? "").replace(/\.[^.]+$/, "").toLowerCase())
          .filter((n) => n.length > 3);
        return item(
          `tags:${f.id}`,
          f.name,
          `Tagged ${tag}`,
          judge(
            "studio.eval.tags.v2",
            `An old app's feature "${f.name}" (in ${m.module}): ${f.summary}\nAn agent tagged it as serving: ${tag}.\nGoing by its code, who uses it and the context below, is that tag right? A product is what is sold (such as a home loan or a credit card); a journey is the path through it (such as origination or top-up); shared means every product uses it.`,
            [
              () => around(root, f.code),
              () => (names.length ? searchCodeAsync(root, oldUnits, names) : []),
              () => searchCodeAsync(root, oldUnits, wordsOf(`${f.name} ${f.summary}`, 10)),
            ],
            [
              doc.focus
                ? `The project's focus: ${doc.focus.label} (products: ${doc.focus.products.join(", ") || "any"}; journeys: ${doc.focus.journeys.join(", ") || "any"}).`
                : "The project has no focus set.",
              ...(known.length ? [`Tags in use in this old app: ${known.join("; ")}.`] : []),
              ...(siblings.length
                ? [`Other features of the same module and their tags:`, ...siblings]
                : []),
            ],
          ),
        );
      });
    },
  };

  const placing: EvalCheck = {
    id: "placing",
    label: "Gap analysis · Placing",
    about: "Whether old features are placed on the new app's capability that really does them.",
    sample: (_id, again, fresh) => {
      const { doc, project, root, units } = ctx();
      const caps = capName(doc);
      const features = readInventory(project).flatMap((m) =>
        m.features.filter(
          (f) => f.capabilityId && caps.has(f.capabilityId) && f.treatment !== "retire",
        ),
      );
      if (features.length === 0) return "No old features placed yet.";
      return pick(features, (f) => `placing:${f.id}`, again, fresh).map((f) => {
        const c = caps.get(f.capabilityId ?? "");
        return item(
          `placing:${f.id}`,
          f.name,
          `Placed on ${c?.area} › ${c?.cap.name}`,
          judge(
            "studio.eval.placing.v2",
            `An old app's feature "${f.name}": ${f.summary}\nIt was placed on the new app's capability "${c?.cap.name}": ${c?.cap.summary}\nGoing by both apps' code, is that the right home for it in the new app: does that capability do this job, or plainly mean to? "wrong" when the new app does it elsewhere or the capability is about something else.`,
            [
              () => (root ? around(root, f.code.slice(0, 3)) : []),
              async () =>
                c ? (await searchCodeAsync(project, units, capTerms(doc, c.cap))).slice(0, 6) : [],
              async () =>
                (
                  await searchCodeAsync(project, units, wordsOf(`${f.name} ${f.summary}`, 10))
                ).slice(0, 6),
              async () => searchCodeAsync(project, units, wordsOf(f.name, 4)),
            ],
            [`The new app's capability lives in its area "${c?.area}".`],
          ),
        );
      });
    },
  };

  const compare: EvalCheck = {
    id: "compare",
    label: "Gap analysis · Compare",
    about: "Whether a compare point (same, different, missing) is right about the new app.",
    sample: (_id, again, fresh) => {
      const { doc, project, root, units } = ctx();
      const caps = capName(doc);
      const points = doc.parity
        .filter((p) => p.status === "done")
        .flatMap((p) => p.items.filter((i) => !i.contractId).map((i) => ({ p, i })));
      if (points.length === 0) return "Nothing compared yet.";
      return pick(points, ({ i }) => `compare:${i.id}`, again, fresh).map(({ p, i }) => {
        const c = caps.get(p.capabilityId);
        const said = RESULT_WORDS[i.result] ?? i.result;
        return item(
          `compare:${i.id}`,
          `${c?.cap.name ?? "A capability"}: ${i.subject}`,
          `The new app ${said}`,
          judge(
            "studio.eval.compare.v2",
            `Comparing an old app with its new one, on "${i.subject}" (${c?.cap.name ?? "a capability"}):\nThe old app: ${i.legacySays || "(not said)"}\nThe compare said the new app ${said}: ${i.currentSays || "(not said)"}\nGoing by both apps' code, is that result right? For "doesn't do it", "wrong" means the new app's code below does do it.`,
            [
              () => [
                ...(root && i.legacy ? around(root, [i.legacy]) : []),
                ...(i.current ? around(project, [i.current]) : []),
              ],
              async () =>
                (
                  await searchCodeAsync(project, units, wordsOf(`${i.subject} ${i.legacySays}`, 10))
                ).slice(0, 6),
              async () =>
                c ? (await searchCodeAsync(project, units, capTerms(doc, c.cap))).slice(0, 6) : [],
            ],
          ),
        );
      });
    },
  };

  const gaps: EvalCheck = {
    id: "gaps",
    label: "Plan · Gaps",
    about: "Whether a gap from the plan is real: the new app doesn't do it yet.",
    sample: (_id, again, fresh) => {
      const { doc, project, units } = ctx();
      const open = doc.domains.flatMap((d) =>
        d.capabilities.filter((c) => c.gap).map((c) => ({ d, c })),
      );
      if (open.length === 0) return "No gaps from the plan yet.";
      return pick(open, ({ c }) => `gaps:${c.id}`, again, fresh).map(({ d, c }) =>
        item(
          `gaps:${c.id}`,
          `${d.name} › ${c.name}`,
          c.gap?.line ?? "",
          judge(
            "studio.eval.gaps.v2",
            `The plan says the new app's capability "${c.name}" (${c.summary}) still has this gap: ${c.gap?.line}\nGoing by the new app's code, front end and back end, is the gap real, that is, the new app really doesn't do this yet? "right" means the gap is real; "wrong" means the code below already does it.`,
            [
              async () =>
                (
                  await searchCodeAsync(
                    project,
                    units,
                    wordsOf(`${c.name} ${c.gap?.line ?? ""}`, 10),
                  )
                ).slice(0, 6),
              async () => (await searchCodeAsync(project, units, capTerms(doc, c))).slice(0, 6),
              async () => searchCodeAsync(project, units, wordsOf(c.gap?.line ?? c.name, 5)),
            ],
          ),
        ),
      );
    },
  };

  const steps = stepChecks(studio, projectId, 12);
  // In the order of Studio's steps.
  return [tags, steps.map, placing, compare, auditCheck(studio, projectId), gaps, steps.decisions];
}

const Fixes = z.object({ fixes: upTo(z.string(), 8) });

/** What to fix, from the wrong results: plain lines a person can act on, without code. */
export async function studioEvalFixes(
  studio: StudioService,
  projectId: string,
  wrong: EvalSample[],
): Promise<string[]> {
  const asked = await askJson(
    studio,
    projectId,
    "studio.eval.fixes",
    "You review where an app-analysis tool's agent steps went wrong. Answer with one JSON object and nothing else.",
    [
      "Code Factory's Product Studio reads an old app and a new app with agents: it maps the new app, tags old features by product and journey, places them on the new app's capabilities, compares the two apps, lists gaps, and the person accepts work in Decisions. A reviewer checked a sample again and found the results below wrong.",
      "Find the patterns: what each step tends to get wrong, and what to change in that step so it gets it right. One plain line each, at most 8, the most common first, each naming the step (Discovery tags or map, Gap analysis placing or compare, Plan gaps, or Decisions; a Compare audit result is about Compare). No code, file names or identifiers.",
      "",
      'Answer as {"fixes": ["..."]}.',
      "",
      ...wrong.map((s) => `- ${s.check}: ${s.subject}. It said: ${s.claim}. Reviewer: ${s.why}`),
    ].join("\n"),
    Fixes,
  );
  return [...auditAdvice(wrong), ...(asked.ok ? asked.data.fixes.map(plain).filter(Boolean) : [])];
}

function item(id: string, subject: string, claim: string, judge: EvalItem["judge"]): EvalItem {
  return { id, subject, claim, judge };
}

/** Those asked for again first, then others at random, `fresh` of them. */
function pick<T>(all: T[], idOf: (t: T) => string, again: Set<string>, fresh: number): T[] {
  const first = all.filter((t) => again.has(idOf(t)));
  const rest = all.filter((t) => !again.has(idOf(t)));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j] as T, rest[i] as T];
  }
  return [...first, ...rest.slice(0, fresh)];
}

/** The lines around each place, numbered, a few places at most. */
function around(root: string, refs: StudioCodeRef[]): CodeSnippet[] {
  return refs.slice(0, 4).flatMap((r) => {
    const text = readText(join(root, r.path), 200_000);
    if (!text) return [];
    const lines = text.split("\n");
    const at = (r.line ?? 1) - 1;
    const from = Math.max(0, at - (r.line ? 20 : 0));
    const to = Math.min(lines.length, at + (r.line ? 30 : 60));
    return [
      {
        at: `${r.path}:${from + 1}`,
        text: lines
          .slice(from, to)
          .map((l, k) => `${from + k + 1}: ${l.slice(0, 240)}`)
          .join("\n"),
      },
    ];
  });
}

/** One plain line, with anything in backticks taken out, so no code reaches the screen. */
function plain(text: string): string {
  return text
    .replace(/`[^`]*`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}
