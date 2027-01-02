import type { StudioCapability, StudioChange, StudioDoc } from "@codefactory/contracts";
import { z } from "zod";
import type { EvalCheck, EvalItem } from "../evals/evals-service";
import { askJson } from "./ask";
import { type CodeSnippet, searchCodeWide, searchTerms, unitsOf, wordsOf } from "./code-index";
import type { StudioService } from "./studio-service";

/**
 * Evals for the steps the other checks don't cover: Discovery's map of the new app (is each
 * capability as built as it says?) and Decisions (does accepted work still need doing in the new
 * app's code?). Each samples saved results and has an agent judge them against a search of every
 * app of the new code, with where. They run only when the person runs the evals, on Studio's
 * checking model, and calibrate on the project's own data.
 */

const SYSTEM =
  "You check one result of an earlier agent step against the real code, as an independent reviewer. Answer with one JSON object and nothing else.";

const Judged = z.object({
  verdict: z.enum(["right", "partly", "wrong", "unsure"]).catch("unsure"),
  at: z.string().nullable().catch(null),
  why: z.string().catch(""),
});

const STATE: Record<StudioCapability["state"], string> = {
  built: "built: the new app does it",
  partial: "partly built: the new app does some of it",
  missing: "not built: the new app doesn't do it yet",
};

export function stepChecks(
  studio: StudioService,
  projectId: string,
  fresh: number,
): {
  map: EvalCheck;
  decisions: EvalCheck;
} {
  const ctx = () => {
    const doc = studio.doc(projectId);
    return {
      doc,
      root: studio.deps.project(projectId).path,
      units: unitsOf(doc.appProfiles.filter((p) => p.status === "done")),
    };
  };
  const judge =
    (
      job: string,
      question: string,
      terms: string[],
      root: string,
      units: ReturnType<typeof unitsOf>,
    ) =>
    async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const found: CodeSnippet[] = (await searchCodeWide(root, units, terms)).slice(0, 12);
      if (found.length === 0)
        return {
          verdict: "unsure" as const,
          why: "A search of every app found nothing to judge by.",
          unsure: "no-code" as const,
        };
      const asked = await askJson(
        studio,
        projectId,
        job,
        SYSTEM,
        [
          question,
          "",
          '"verdict": "right" when the code below bears the result out, "partly" when only some of it holds, "wrong" when the code shows otherwise, "unsure" only when it can\'t settle it. "at": "path:line" of the code that settles it, one of the places below, or null. "why": one plain sentence a product person understands, no code or file names.',
          "",
          'Answer as {"verdict", "at", "why"}.',
          "",
          "## Code a search of every app of the new code found",
          ...found.map((s) => `${s.at}\n${s.text}`),
        ].join("\n"),
        Judged,
        { reuse: true },
      );
      if (!asked.ok) return null;
      const a = asked.data;
      const path = a.at?.trim().replace(/:\d+$/, "");
      const known = path && found.some((s) => s.at.startsWith(`${path}:`)) ? a.at?.trim() : null;
      return {
        verdict:
          a.verdict === "right"
            ? ("right" as const)
            : a.verdict === "unsure"
              ? ("unsure" as const)
              : ("wrong" as const),
        partly: a.verdict === "partly",
        why: a.why
          .replace(/`[^`]*`/g, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 400),
        unsure: a.verdict === "unsure" ? ("not-settled" as const) : null,
        at: known ?? null,
      };
    };

  const map: EvalCheck = {
    id: "map",
    label: "Discovery · New app map",
    about: "Whether each capability on the new app's map is as built as the map says, by its code.",
    sample: (_id, again) => {
      const { doc, root, units } = ctx();
      const caps = doc.domains.flatMap((d) => d.capabilities.map((c) => ({ d, c })));
      if (caps.length === 0) return "No map of the new app yet.";
      return pick(caps, (x) => `map:${x.c.id}`, again, fresh).map(
        ({ d, c }): EvalItem => ({
          id: `map:${c.id}`,
          group: d.name,
          subject: `${d.name} › ${c.name}`,
          claim: `The map says it is ${STATE[c.state]}`,
          judge: judge(
            "studio.eval.map",
            `The map of a new app says its capability "${c.name}" (${c.summary || "no summary"}) is ${STATE[c.state]}. Going by the code below, front end and back end, is that right? Built means every part it does has working code behind it, across the services and the front end; partly built when only some parts do; not built when the only code is reads, styling or stubs.`,
            capTerms(doc, c),
            root,
            units,
          ),
        }),
      );
    },
  };

  const decisions: EvalCheck = {
    id: "decisions",
    label: "Decisions · Accepted work",
    about:
      "Whether work accepted in Decisions still needs doing: the new app's code doesn't already do it.",
    sample: (_id, again) => {
      const { doc, root, units } = ctx();
      const accepted = doc.changes.filter((c) => c.status === "accepted");
      if (accepted.length === 0) return "Nothing accepted in Decisions yet.";
      return pick(accepted, (c) => `decisions:${c.id}`, again, fresh).map(
        (c): EvalItem => ({
          id: `decisions:${c.id}`,
          group: capName(doc, c),
          subject: c.title,
          claim: "Accepted as work the new app still needs",
          judge: judge(
            "studio.eval.decisions",
            `This work was accepted for a new app: ${c.title}${c.story?.summary ? `. ${c.story.summary}` : ""}\nGoing by the code below, does the new app still need it, that is, its code doesn't already do this? "right" means it still needs doing; "wrong" means the code already does it.`,
            wordsOf(`${c.title} ${c.story?.summary ?? ""}`, 12),
            root,
            units,
          ),
        }),
      );
    },
  };
  return { map, decisions };
}

function capTerms(doc: StudioDoc, c: StudioCapability): string[] {
  return searchTerms(
    c,
    doc.evidence.filter((e) => e.capabilityId === c.id || c.evidence.includes(e.id)),
  );
}

function capName(doc: StudioDoc, change: StudioChange): string {
  const cap = doc.domains.flatMap((d) => d.capabilities).find((c) => c.id === change.capabilityId);
  return cap?.name ?? "Other";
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
