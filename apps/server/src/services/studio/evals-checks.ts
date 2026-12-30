import { join } from "node:path";
import type { EvalSample, EvalVerdict, StudioCodeRef, StudioDoc } from "@codefactory/contracts";
import { z } from "zod";
import type { EvalCheck, EvalItem } from "../evals/evals-service";
import { askJson } from "./ask";
import { type CodeSnippet, searchCodeAsync, unitsOf, wordsOf } from "./code-index";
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
  const judge =
    (job: string, question: string, code: () => CodeSnippet[] | Promise<CodeSnippet[]>) =>
    async (): Promise<{ verdict: EvalVerdict; why: string } | null> => {
      // Searching reads files synchronously: let the server answer first.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const found = await code();
      const asked = await askJson(
        studio,
        projectId,
        job,
        SYSTEM,
        [
          question,
          "",
          'Answer "right" when the code below plainly supports the result, "wrong" when it plainly doesn\'t, and "unsure" when what is shown can\'t settle it.',
          '"why" is one plain sentence a product person understands: what the code shows. No code, file names, paths or identifiers in it.',
          "",
          'Answer as {"verdict", "why"}.',
          "",
          "## Code",
          ...(found.length > 0
            ? found.map((s) => `${s.at}\n${s.text}`)
            : ["(a search found nothing)"]),
        ].join("\n"),
        Judged,
        { reuse: true },
      );
      return asked.ok ? { verdict: asked.data.verdict, why: plain(asked.data.why) } : null;
    };
  const capName = (doc: StudioDoc) =>
    new Map(
      doc.domains.flatMap((d) =>
        d.capabilities.map(
          (c) => [c.id, { area: d.name, name: c.name, summary: c.summary }] as const,
        ),
      ),
    );

  const tags: EvalCheck = {
    id: "tags",
    label: "Tags",
    about: "Whether old features are tagged with the right product and journey.",
    sample: (_id, again, fresh) => {
      const { doc, project, root } = ctx();
      if (!root) return "Add the old app first.";
      const features = readInventory(project).flatMap((m) =>
        m.features.filter((f) => f.scope && !f.scope.confirmed),
      );
      if (features.length === 0) return "No agent tags saved yet.";
      return pick(features, (f) => `tags:${f.id}`, again, fresh).map((f) => {
        const s = f.scope;
        const tag = s?.shared
          ? "shared by every product"
          : `${s?.product || "no product"} › ${s?.journey || "no journey"}`;
        return item(
          `tags:${f.id}`,
          f.name,
          `Tagged ${tag}`,
          judge(
            "studio.eval.tags",
            `An old app's feature "${f.name}": ${f.summary}\nAn agent tagged it as serving: ${tag}.${doc.focus ? ` (The project's focus is ${doc.focus.label}.)` : ""}\nGoing by its code, is that tag right?`,
            () => around(root, f.code),
          ),
        );
      });
    },
  };

  const placing: EvalCheck = {
    id: "placing",
    label: "Placing",
    about: "Whether old features are placed on the new app's capability that really does them.",
    sample: (_id, again, fresh) => {
      const { doc, project, units } = ctx();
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
          `Placed on ${c?.area} › ${c?.name}`,
          judge(
            "studio.eval.placing",
            `An old app's feature "${f.name}": ${f.summary}\nIt was placed on the new app's capability "${c?.name}": ${c?.summary}\nGoing by the new app's code, does the new app do this feature in that capability (or plainly mean to)?`,
            () =>
              searchCodeAsync(
                project,
                units,
                wordsOf(`${f.name} ${f.summary} ${c?.name ?? ""}`, 8),
              ),
          ),
        );
      });
    },
  };

  const compare: EvalCheck = {
    id: "compare",
    label: "Compare",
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
          `${c?.name ?? "A capability"}: ${i.subject}`,
          `The new app ${said}`,
          judge(
            "studio.eval.compare",
            `Comparing an old app with its new one, on "${i.subject}" (${c?.name ?? "a capability"}):\nThe old app: ${i.legacySays || "(not said)"}\nThe compare said the new app ${said}: ${i.currentSays || "(not said)"}\nGoing by both apps' code, is that result right?`,
            async () => [
              ...(root && i.legacy ? around(root, [i.legacy]) : []),
              ...(i.current
                ? around(project, [i.current])
                : (
                    await searchCodeAsync(
                      project,
                      units,
                      wordsOf(`${i.subject} ${i.legacySays}`, 8),
                    )
                  ).slice(0, 6)),
            ],
          ),
        );
      });
    },
  };

  const gaps: EvalCheck = {
    id: "gaps",
    label: "Gaps",
    about: "Whether a gap from gap analysis is real: the new app doesn't do it yet.",
    sample: (_id, again, fresh) => {
      const { doc, project, units } = ctx();
      const open = doc.domains.flatMap((d) =>
        d.capabilities.filter((c) => c.gap).map((c) => ({ d, c })),
      );
      if (open.length === 0) return "No gaps from gap analysis yet.";
      return pick(open, ({ c }) => `gaps:${c.id}`, again, fresh).map(({ d, c }) =>
        item(
          `gaps:${c.id}`,
          `${d.name} › ${c.name}`,
          c.gap?.line ?? "",
          judge(
            "studio.eval.gaps",
            `Gap analysis says the new app's capability "${c.name}" (${c.summary}) still has this gap: ${c.gap?.line}\nGoing by the new app's code, is the gap real, that is, the new app really doesn't do this yet? "right" means the gap is real.`,
            () => searchCodeAsync(project, units, wordsOf(`${c.name} ${c.gap?.line ?? ""}`, 8)),
          ),
        ),
      );
    },
  };

  return [tags, placing, compare, gaps];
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
      "Code Factory's Product Studio reads an old app and a new app with agents: it tags old features by product and journey, places them on the new app's capabilities, compares the two apps, and lists gaps. A reviewer checked a sample again and found the results below wrong.",
      "Find the patterns: what each step tends to get wrong, and what to change in that step so it gets it right. One plain line each, at most 8, the most common first, each naming the step (Tags, Placing, Compare or Gaps). No code, file names or identifiers.",
      "",
      'Answer as {"fixes": ["..."]}.',
      "",
      ...wrong.map((s) => `- ${s.check}: ${s.subject}. It said: ${s.claim}. Reviewer: ${s.why}`),
    ].join("\n"),
    Fixes,
  );
  return asked.ok ? asked.data.fixes.map(plain).filter(Boolean) : [];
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
    const from = Math.max(0, at - (r.line ? 12 : 0));
    const to = Math.min(lines.length, at + (r.line ? 18 : 40));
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
