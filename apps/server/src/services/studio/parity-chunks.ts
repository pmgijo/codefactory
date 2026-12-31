import type {
  StudioLegacyFeature,
  StudioLegacyModule,
  StudioLegacyRule,
} from "@codefactory/contracts";
import { isProofPath } from "./parity-evidence";

/**
 * A capability's old code and rules, cut into parts small enough to compare whole: about 35
 * rules and 60,000 characters of code each. Parts follow the code's own lines: a feature's files
 * stay together where they fit, a long file is cut where a function or block starts (with a few
 * lines repeated across the cut), and each rule goes with the piece of code it points to. A small
 * capability is one part. Nothing is left out: every live rule is in exactly one part, and every
 * line of every file is in at least one.
 */

export const RULES_PER_CHUNK = 35;
export const CODE_PER_CHUNK = 60_000;
/** The most of one file in one piece; a longer file is cut into pieces. */
export const PIECE = 20_000;
/** Lines repeated on each side of a cut, so logic across it is seen whole in one piece. */
const OVERLAP = 30;
/** A cut may fall after a blank line or a closing brace, or before a line starting a declaration. */
const AFTER = /^\s*$|^\s{0,4}[}\]]/;
const BEFORE =
  /^\s{0,4}(public|private|protected|internal|static|export|function|def|class|interface|async|@)\b/;

export interface ChunkPart {
  path: string;
  /** Its lines in the file, from 1. */
  from: number;
  to: number;
  /** The lines, numbered as in the file. */
  text: string;
}

export interface Chunk {
  n: number;
  features: { name: string; module: string; summary: string; steps: string[] }[];
  rules: StudioLegacyRule[];
  /** Each rule's feature, by the rule's id. */
  owners: Map<string, string>;
  parts: ChunkPart[];
}

type Feature = { mod: StudioLegacyModule; feature: StudioLegacyFeature };

/** A file's text cut into pieces of at most `PIECE` characters, at boundaries, overlapping. */
export function piecesOf(path: string, text: string): ChunkPart[] {
  const lines = text.split("\n");
  const out: ChunkPart[] = [];
  let start = 0;
  while (start < lines.length) {
    let end = start;
    let size = 0;
    while (end < lines.length && size + (lines[end]?.length ?? 0) + 1 <= PIECE) {
      size += (lines[end]?.length ?? 0) + 1;
      end++;
    }
    if (end === start) end = start + 1;
    // Cut at the last boundary in the second half of the piece, when the file goes on.
    if (end < lines.length) {
      for (let k = end - 1; k > start + (end - start) / 2; k--) {
        if (AFTER.test(lines[k] ?? "")) {
          end = k + 1;
          break;
        }
        if (BEFORE.test(lines[k] ?? "")) {
          end = k;
          break;
        }
      }
    }
    out.push({
      path,
      from: start + 1,
      to: end,
      text: lines
        .slice(start, end)
        .map((l, i) => `${start + i + 1}: ${l}`)
        .join("\n"),
    });
    if (end >= lines.length) break;
    start = Math.max(start + 1, end - OVERLAP);
  }
  return out;
}

/** The parts of one capability. `read` gives a file's whole text, or "" when it can't. */
export function chunksOf(features: Feature[], read: (path: string) => string): Chunk[] {
  type Unit = { f: Feature; part: ChunkPart | null; rules: StudioLegacyRule[] };
  const units: Unit[] = [];
  const read1 = new Map<string, ChunkPart[]>();
  for (const f of features) {
    const rules = f.feature.rules.filter((r) => r.status !== "retired");
    const paths = [
      ...new Set([
        ...f.feature.code.map((c) => c.path),
        ...rules.flatMap((r) => (r.code ? [r.code.path] : [])),
      ]),
    ].filter(isProofPath);
    const pieces = paths.flatMap((p) => {
      if (!read1.has(p))
        read1.set(
          p,
          piecesOf(p, read(p)).filter((x) => x.text.trim() !== ""),
        );
      return read1.get(p) ?? [];
    });
    // Each rule with the piece its code points to; the rest with the feature's first piece.
    const home = (r: StudioLegacyRule) =>
      pieces.find(
        (x) =>
          r.code?.path === x.path &&
          (r.code.line === null || (r.code.line >= x.from && r.code.line <= x.to)),
      ) ?? pieces[0];
    const mine: Unit[] =
      pieces.length > 0
        ? pieces.map((part) => ({ f, part, rules: [] }))
        : [{ f, part: null, rules: [] }];
    for (const r of rules) {
      const h = home(r);
      (mine.find((u) => u.part === h) ?? mine[0])?.rules.push(r);
    }
    units.push(...mine);
  }
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  const size = (c: Chunk) => c.parts.reduce((n, p) => n + p.text.length, 0);
  const open = () => {
    cur = { n: chunks.length, features: [], rules: [], owners: new Map(), parts: [] };
    chunks.push(cur);
    return cur;
  };
  const addFeature = (c: Chunk, f: Feature) => {
    if (!c.features.some((x) => x.name === f.feature.name && x.module === f.mod.module))
      c.features.push({
        name: f.feature.name,
        module: f.mod.module,
        summary: f.feature.summary,
        steps: f.feature.steps,
      });
  };
  for (const u of units) {
    // A piece with more rules than one part takes goes in several parts, the code repeated.
    const groups: StudioLegacyRule[][] = [];
    for (let i = 0; i < u.rules.length; i += RULES_PER_CHUNK)
      groups.push(u.rules.slice(i, i + RULES_PER_CHUNK));
    if (groups.length === 0) groups.push([]);
    for (const g of groups) {
      let c: Chunk = cur ?? open();
      const codeFits = !u.part || size(c) + u.part.text.length <= CODE_PER_CHUNK;
      const rulesFit = c.rules.length + g.length <= RULES_PER_CHUNK;
      if ((c.parts.length > 0 || c.rules.length > 0) && !(codeFits && rulesFit)) c = open();
      addFeature(c, u.f);
      c.rules.push(...g);
      for (const r of g) c.owners.set(r.id, u.f.feature.name);
      if (u.part && !c.parts.some((p) => p.path === u.part?.path && p.from === u.part.from))
        c.parts.push(u.part);
    }
  }
  return chunks.length > 0
    ? chunks
    : [{ n: 0, features: [], rules: [], owners: new Map(), parts: [] }];
}
