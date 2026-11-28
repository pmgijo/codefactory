/**
 * A new context document's file, built from the Add document form (§12.7), so the form can show
 * what the server would read from it before anything is saved. The server writes the real file.
 */

/** A value that is a plain YAML scalar as typed: words, spaces and a few separators. */
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u;
/** Plain scalars YAML reads as something other than text. */
const NOT_TEXT = /^(?:true|false|null|yes|no|on|off|~|[\d._-]+)$/i;

/** `value` as a YAML scalar: as it is when that is safe, else double-quoted. */
function scalar(value: string): string {
  return PLAIN.test(value) && !NOT_TEXT.test(value) ? value : JSON.stringify(value);
}

/** The comma-separated words a person typed, trimmed, without empties or repeats. */
export function splitTerms(text: string): string[] {
  const terms = text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  return [...new Set(terms)];
}

export interface NewDocFields {
  title: string;
  keywords: string[];
  body: string;
}

/** The document's file: front matter with its title and keywords, then the text. */
export function newDocContents({ title, keywords, body }: NewDocFields): string {
  const lines = [`title: ${scalar(title.trim())}`];
  if (keywords.length > 0) {
    lines.push("keywords:", ...keywords.map((k) => `  - ${scalar(k)}`));
  }
  const text = body.trim();
  return `---\n${lines.join("\n")}\n---\n${text ? `\n${text}\n` : ""}`;
}
