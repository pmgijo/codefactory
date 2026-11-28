import { CONTEXT_SUMMARY_MAX, ContextDocMeta } from "@codefactory/contracts";
import { parseDocument, parse as parseYaml, stringify } from "yaml";
import { z } from "zod";

/**
 * A context document's file (§12.7): YAML front matter (`ContextDocMeta`) and a Markdown body,
 * the same shape as an automation file. Throws an `Error` with a readable message when the file
 * is not a valid document.
 */

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/;

export interface ParsedContextFile {
  meta: ContextDocMeta;
  body: string;
}

export function parseContextMarkdown(text: string): ParsedContextFile {
  const match = FRONTMATTER.exec(text);
  if (!match) throw new Error("Missing YAML front matter (the file must start with ---)");
  let raw: unknown;
  try {
    raw = parseYaml(match[1] ?? "");
  } catch (error) {
    throw new Error(`Invalid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = ContextDocMeta.safeParse(raw ?? {});
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  return { meta: parsed.data, body: (match[2] ?? "").trim() };
}

/** The front matter fields worth writing: defaults and empty lists are left out. */
function writtenMeta(meta: ContextDocMeta): Record<string, unknown> {
  return {
    title: meta.title,
    ...(meta.summary ? { summary: meta.summary } : {}),
    ...(meta.tags.length ? { tags: meta.tags } : {}),
    ...(meta.keywords.length ? { keywords: meta.keywords } : {}),
    ...(meta.workTypes.length ? { workTypes: meta.workTypes } : {}),
    ...(meta.inject !== "match" ? { inject: meta.inject } : {}),
    ...(meta.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
    ...(meta.reviewEveryDays ? { reviewEveryDays: meta.reviewEveryDays } : {}),
    ...(meta.lastReviewedAt ? { lastReviewedAt: meta.lastReviewedAt } : {}),
  };
}

/** A new document's file from its fields. */
export function serializeContextMarkdown(meta: ContextDocMeta, body: string): string {
  const text = body.trim();
  return `---\n${stringify(writtenMeta(meta))}---\n${text ? `\n${text}\n` : ""}`;
}

/**
 * The file with one front matter field set, everything else as written: comments, key order and
 * keys CodeFactory doesn't know stay. Throws when the file has no valid front matter.
 */
export function setFrontMatterField(text: string, key: string, value: string): string {
  const match = FRONTMATTER.exec(text);
  if (!match) throw new Error("Missing YAML front matter (the file must start with ---)");
  const doc = parseDocument(match[1] ?? "");
  if (doc.errors.length > 0) throw new Error(`Invalid YAML: ${doc.errors[0]?.message}`);
  doc.set(key, value);
  const rest = match[2] ?? "";
  return `---\n${doc.toString()}---\n${rest}`;
}

/** One line cut to `max` at a word, ended with "…". */
function cut(line: string, max: number): string {
  if (line.length <= max) return line;
  const head = line.slice(0, max - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > max / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/**
 * What briefs carry for a document: its declared summary, else its first paragraph of prose
 * (headings, code fences, tables and rules skipped), on one line within `CONTEXT_SUMMARY_MAX`.
 * Empty when the body has no prose.
 */
export function summaryOf(meta: Pick<ContextDocMeta, "summary">, body: string): string {
  if (meta.summary) return meta.summary.replace(/\s+/g, " ");
  const paragraph: string[] = [];
  let fenced = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      if (paragraph.length > 0) break;
      continue;
    }
    if (fenced) continue;
    const skip = line === "" || /^(#{1,6}\s|\||---+$|===+$|<!--)/.test(line);
    if (skip && paragraph.length > 0) break;
    if (!skip) paragraph.push(line);
  }
  return cut(paragraph.join(" ").replace(/\s+/g, " "), CONTEXT_SUMMARY_MAX);
}
