import { createHash, randomUUID } from "node:crypto";
import {
  STUDIO_CODE_SOURCE,
  STUDIO_EVIDENCE_KEPT,
  type StudioDoc,
  type StudioEvidence,
  StudioEvidenceKind,
  type StudioEvidenceRead,
  type StudioUsage,
  type StudioView,
} from "@codefactory/contracts";
import { z } from "zod";
import { notFound } from "../errors";
import { askJson, eachLimited } from "./ask";
import { someText, text } from "./lenient";
import { codeOutline } from "./material";
import { readingFor } from "./source-use";
import type { StudioService } from "./studio-service";

/**
 * The evidence layer: adding or changing a source only reads it into evidence, short claims each
 * with where it came from and the capability on the map it backs. The map itself changes only in
 * a synthesis (`synthesis.ts`). A source whose text hasn't changed since it was read isn't read
 * again; the code counts as one more source (`code`), read from its outline.
 */

const SYSTEM = [
  "You read one source for a product team and list what it says as short, separate claims.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const Answer = z.object({
  evidence: z
    .array(
      z.object({
        location: text(300).default(""),
        claim: someText(1_000),
        kind: StudioEvidenceKind.catch("fact"),
        capabilityId: z.string().nullable().default(null),
      }),
    )
    .transform((a) => a.slice(0, 80)),
});

/** Claims one source gives at most. */
const PER_SOURCE = 80;

export const textHash = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

const claimKey = (e: { location: string; claim: string }) =>
  `${e.location.trim().toLowerCase()}|${e.claim.trim().toLowerCase().replace(/\s+/g, " ")}`;

/** The capabilities on the map, one per line with its id, for tagging. */
export function mapLines(doc: StudioDoc): string[] {
  return doc.domains.flatMap((d) =>
    d.capabilities.map((c) => `- ${c.id}: ${d.name} › ${c.name} (${c.state})`),
  );
}

function prompt(
  title: string,
  text: string,
  map: string[],
  code: boolean,
  reading: string,
): string {
  return [
    code
      ? "List what this code already does for its users, as separate claims: one per feature or area, with the path it lives in as the location."
      : reading,
    "",
    "Rules:",
    "- One claim per item, in a sentence of your own, short and specific. Don't merge two rules into one claim.",
    `- "location": the clause number, section heading or path it comes from.`,
    `- "kind": "requirement", "rule", "pain", "goal", "fact"${code ? ', or "code" for what the code does' : ""}.`,
    `- "capabilityId": the id of the capability below that it backs, or null when none fits.`,
    `- At most ${PER_SOURCE} claims; the ones that matter most first.`,
    "",
    'Answer as {"evidence": [{"location", "claim", "kind", "capabilityId"}]}.',
    "",
    "## Capabilities on the map",
    map.length > 0 ? map.join("\n") : "None yet.",
    "",
    `## ${title}`,
    text,
  ].join("\n");
}

export class StudioEvidenceWork {
  constructor(private readonly studio: StudioService) {}

  /** Read one source into evidence in the background (again, even when unchanged). */
  read(projectId: string, sourceId: string): StudioView {
    const doc = this.studio.doc(projectId);
    if (!doc.sources.some((s) => s.id === sourceId)) {
      throw notFound(`No source ${sourceId}`, "studio_source_not_found");
    }
    const site = doc.sources.find((s) => s.id === sourceId && s.kind === "site");
    if (site?.url) return this.studio.currentApp.start(projectId, site.url);
    this.studio.runInBackground(projectId, `evidence:${sourceId}`, async () => {
      await this.readOne(projectId, sourceId, { force: true });
    });
    return this.studio.view(projectId);
  }

  /**
   * Read every source whose text changed since it was last read, and the code; the rest are kept.
   * Answers a line for each, for the run's list of what it read.
   */
  async refresh(
    projectId: string,
    onUsage: (u: StudioUsage) => void,
    onStep: (line: string) => void,
  ): Promise<string[]> {
    const doc = this.studio.doc(projectId);
    const ids = doc.sources
      .filter((s) => s.kind !== "legacy" && s.kind !== "site")
      .map((s) => s.id);
    const lines: string[] = [];
    const title = (id: string) =>
      id === STUDIO_CODE_SOURCE
        ? "the code"
        : (doc.sources.find((s) => s.id === id)?.title ?? "a source");
    const reading = new Set<string>();
    let done = 0;
    // Says which sources are being read now and how far it got, so the step never just spins.
    const say = () => {
      const claims = this.studio.doc(projectId).evidence.length;
      const now = [...reading].map(title);
      onStep(
        `Reading ${now.length ? now.join(", ") : "sources"} into evidence: ${done} of ${ids.length} done, ${claims} claims so far`,
      );
    };
    await eachLimited(ids, 3, async (id) => {
      reading.add(id);
      say();
      const line = await this.readOne(projectId, id, { force: false, onUsage });
      reading.delete(id);
      lines.push(line);
      done++;
      say();
    });
    // The code's evidence comes from the codebase step (`codebase.ts`), read once and kept.
    const cb = this.studio.doc(projectId).codebase;
    lines.push(
      cb?.status === "done"
        ? `Code: the codebase map of ${cb.units} ${cb.units === 1 ? "unit" : "units"}, kept from ${cb.finishedAt?.slice(0, 10) ?? "earlier"}`
        : "Code: no codebase map (no existing code, or not mapped yet)",
    );
    return lines;
  }

  /** Read one source (or the code) unless its text is unchanged; answers a line on what happened. */
  private async readOne(
    projectId: string,
    sourceId: string,
    opts: { force: boolean; onUsage?: (u: StudioUsage) => void },
  ): Promise<string> {
    const doc = this.studio.doc(projectId);
    const code = sourceId === STUDIO_CODE_SOURCE;
    const source = doc.sources.find((s) => s.id === sourceId);
    if (!code && !source) return "";
    const title = code ? "Code" : (source?.title ?? "");
    const text = code
      ? codeText(this.studio.deps.project(projectId).path)
      : this.sourceText(projectId, doc, sourceId);
    const was = code ? doc.codeEvidence : (source?.evidence ?? null);
    const hash = textHash(text);
    const count = doc.evidence.filter((e) => e.sourceId === sourceId).length;
    if (!opts.force && was?.status === "done" && was.hash === hash) {
      return `${title}: unchanged, ${count} pieces of evidence kept`;
    }
    if (!text.trim()) {
      this.mark(projectId, sourceId, {
        status: "failed",
        hash: null,
        count,
        error: "Nothing could be read from it",
        at: this.at(),
      });
      return `${title}: nothing could be read`;
    }
    this.mark(projectId, sourceId, {
      status: "reading",
      hash: was?.hash ?? null,
      count,
      error: null,
      at: this.at(),
    });
    const asked = await askJson(
      this.studio,
      projectId,
      "studio.evidence",
      SYSTEM,
      prompt(title, text, mapLines(doc), code, source ? readingFor(source) : ""),
      Answer,
      { onUsage: opts.onUsage },
    );
    if (!asked.ok) {
      this.mark(projectId, sourceId, {
        status: "failed",
        hash: was?.hash ?? null,
        count,
        error: asked.error,
        at: this.at(),
      });
      return `${title}: couldn't be read (${asked.error})`;
    }
    const at = this.at();
    let kept = 0;
    this.studio.update(projectId, (d) => {
      const capIds = new Set(d.domains.flatMap((x) => x.capabilities.map((c) => c.id)));
      // A claim read again keeps its id, so what cites it still does.
      const old = new Map(
        d.evidence.filter((e) => e.sourceId === sourceId).map((e) => [claimKey(e), e]),
      );
      const fresh: StudioEvidence[] = [];
      const seen = new Set<string>();
      for (const e of asked.data.evidence.slice(0, PER_SOURCE)) {
        const k = claimKey(e);
        if (seen.has(k)) continue;
        seen.add(k);
        const prev = old.get(k);
        fresh.push({
          id: prev?.id ?? randomUUID(),
          sourceId,
          location: e.location,
          claim: e.claim,
          kind: code ? "code" : e.kind,
          capabilityId:
            prev?.capabilityId ??
            (e.capabilityId && capIds.has(e.capabilityId) ? e.capabilityId : null),
          at: prev?.at ?? at,
        });
      }
      kept = fresh.length;
      const read: StudioEvidenceRead = { status: "done", hash, count: kept, error: null, at };
      const evidence = [...d.evidence.filter((e) => e.sourceId !== sourceId), ...fresh].slice(
        -STUDIO_EVIDENCE_KEPT,
      );
      return code
        ? { ...d, evidence, codeEvidence: read }
        : {
            ...d,
            evidence,
            sources: d.sources.map((s) => (s.id === sourceId ? { ...s, evidence: read } : s)),
          };
    });
    return `${title}: ${kept} pieces of evidence`;
  }

  private sourceText(projectId: string, doc: StudioDoc, sourceId: string): string {
    return this.studio.scans.readSources(projectId, doc).find((s) => s.id === sourceId)?.text ?? "";
  }

  private mark(projectId: string, sourceId: string, read: StudioEvidenceRead) {
    this.studio.update(projectId, (d) =>
      sourceId === STUDIO_CODE_SOURCE
        ? { ...d, codeEvidence: read }
        : {
            ...d,
            sources: d.sources.map((s) => (s.id === sourceId ? { ...s, evidence: read } : s)),
          },
    );
  }

  private at(): string {
    return this.studio.now().toISOString();
  }
}

/** The code's outline as one text: the README's start, then its paths. */
function codeText(root: string): string {
  const outline = codeOutline(root);
  return [
    outline.readme ? `README:\n${outline.readme}\n` : "",
    `Paths${outline.truncated ? " (first part only)" : ""}:`,
    outline.paths.join("\n"),
  ].join("\n");
}

/** Mark evidence that was being read when the server stopped as failed. */
export function settleEvidence(
  doc: StudioDoc,
  running: (job: string) => boolean,
  why: string,
): StudioDoc {
  const settle = (id: string, r: StudioEvidenceRead | null) =>
    r?.status === "reading" && !running(`evidence:${id}`) && !running("scan")
      ? { ...r, status: "failed" as const, error: why }
      : r;
  return {
    ...doc,
    codeEvidence: settle(STUDIO_CODE_SOURCE, doc.codeEvidence),
    sources: doc.sources.map((s) => ({ ...s, evidence: settle(s.id, s.evidence) })),
  };
}
