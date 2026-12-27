import { createHash } from "node:crypto";
import type { StudioClause, StudioClauseChange } from "@codefactory/contracts";

/**
 * A policy or procedure split into clauses for the policy watcher (`docs/product-studio.md`,
 * "Sources and policy clauses"): a clause starts at a numbered line ("4.2.1 Rental income",
 * "Section 6", "Clause 12.3") or a Markdown heading; with neither, each paragraph is one. Each
 * clause keeps a stable id (its number or heading, else its place) and a hash of its text, so a
 * changed clause shows as a new hash under the same id.
 */

const NUMBERED =
  /^\s*(?:(?:section|clause|rule|article|part)\s+)?(\d+(?:\.\d+){0,5})[.)]?\s+(\S.{0,180})$/i;
const HEADING = /^\s*#{1,6}\s+(.{1,180})$/;

const norm = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
export const clauseHash = (text: string) =>
  createHash("sha256").update(norm(text)).digest("hex").slice(0, 16);

export interface ParsedClause extends StudioClause {
  text: string;
}

export function splitClauses(text: string): ParsedClause[] {
  const lines = text.split(/\r?\n/);
  const out: { id: string; title: string; lines: string[] }[] = [];
  const seen = new Map<string, number>();
  const unique = (id: string) => {
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return n === 1 ? id : `${id} (${n})`;
  };
  let marked = false;
  for (const line of lines) {
    const num = NUMBERED.exec(line);
    const head = num ? null : HEADING.exec(line);
    if (num?.[1] && num[2]) {
      marked = true;
      out.push({ id: unique(num[1]), title: num[2].trim(), lines: [] });
    } else if (head?.[1]) {
      marked = true;
      const title = head[1].trim();
      out.push({ id: unique(title.slice(0, 80)), title, lines: [] });
    } else if (out.length > 0) {
      out[out.length - 1]?.lines.push(line);
    } else if (line.trim()) {
      out.push({ id: "intro", title: "", lines: [line] });
    }
  }
  if (!marked) {
    // No numbers or headings: each paragraph is a clause, by its place.
    return text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 2_000)
      .map((p, i) => ({ id: `p${i + 1}`, title: p.slice(0, 80), hash: clauseHash(p), text: p }));
  }
  return out.slice(0, 2_000).map((c) => {
    const body = [c.title, ...c.lines].join("\n").trim();
    return { id: c.id, title: c.title.slice(0, 200), hash: clauseHash(body), text: body };
  });
}

/** The clauses only (what a source keeps), without their text. */
export const clausesOf = (text: string): StudioClause[] =>
  splitClauses(text).map(({ id, title, hash }) => ({ id, title, hash }));

/** What changed between a source's last clauses and a new read of its text. */
export function diffClauses(
  before: StudioClause[],
  text: string,
  beforeText = "",
): StudioClauseChange[] {
  const now = splitClauses(text);
  const was = new Map(splitClauses(beforeText).map((c) => [c.id, c.text]));
  const old = new Map(before.map((c) => [c.id, c]));
  const changes: StudioClauseChange[] = [];
  const cut = (s: string | undefined) => (s ?? "").slice(0, 2_000);
  for (const c of now) {
    const prev = old.get(c.id);
    if (!prev)
      changes.push({ id: c.id, change: "added", title: c.title, was: "", now: cut(c.text) });
    else if (prev.hash !== c.hash)
      changes.push({
        id: c.id,
        change: "changed",
        title: c.title,
        was: cut(was.get(c.id)),
        now: cut(c.text),
      });
  }
  const ids = new Set(now.map((c) => c.id));
  for (const c of before) {
    if (!ids.has(c.id))
      changes.push({
        id: c.id,
        change: "removed",
        title: c.title,
        was: cut(was.get(c.id)),
        now: "",
      });
  }
  return changes.slice(0, 100);
}
