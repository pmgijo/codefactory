import { createHash } from "node:crypto";
import { BRIEF_SOURCE_MAX_CHARS, redactAndCount } from "@codefactory/contracts";
import { strFromU8, unzipSync } from "fflate";

/**
 * Turning what people bring to a brief (§12.9) into plain text the analyst can read and cite:
 * meeting captions without their timing noise, Word documents, saved web pages. Then the text is
 * tidied, secret-looking values are masked and it is cut to `BRIEF_SOURCE_MAX_CHARS`.
 */

export interface PreparedText {
  text: string;
  chars: number;
  hash: string;
  masked: number;
  truncated: boolean;
}

/** Tidy, mask and cap text for storage. */
export function prepareSourceText(raw: string): PreparedText {
  const tidy = raw
    .replace(/\r\n?/g, "\n")
    .replace(/ /g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const truncated = tidy.length > BRIEF_SOURCE_MAX_CHARS;
  const redaction = redactAndCount(truncated ? tidy.slice(0, BRIEF_SOURCE_MAX_CHARS) : tidy);
  return {
    text: redaction.text,
    chars: redaction.text.length,
    hash: createHash("sha256").update(redaction.text).digest("hex"),
    masked: redaction.count,
    truncated,
  };
}

const CUE_TIME = /^(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;

/**
 * WebVTT or SRT captions as a readable transcript: one line per cue, `[mm:ss] Speaker: words`,
 * with consecutive cues of one speaker joined. Teams writes the speaker as `<v Name>`.
 */
export function captionsToText(raw: string): string {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const out: { at: string; speaker: string; text: string }[] = [];
  let at = "";
  let inCue = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (CUE_TIME.test(trimmed)) {
      at = shortTime(trimmed.split("-->")[0]?.trim() ?? "");
      inCue = true;
      continue;
    }
    if (!trimmed) {
      inCue = false;
      continue;
    }
    if (!inCue || /^WEBVTT/.test(trimmed) || /^NOTE\b/.test(trimmed)) continue;
    const voice = /^<v\s+([^>]+)>(.*?)(<\/v>)?$/.exec(trimmed);
    const colon = /^([A-Z][\w .'-]{1,40}):\s+(.+)$/.exec(trimmed);
    const speaker = voice?.[1]?.trim() ?? colon?.[1]?.trim() ?? "";
    const text = stripTags(voice?.[2] ?? colon?.[2] ?? trimmed).trim();
    if (!text) continue;
    const last = out.at(-1);
    if (last && (last.speaker === speaker || !speaker)) {
      last.text = `${last.text} ${text}`;
    } else {
      out.push({ at, speaker, text });
    }
  }
  return out.map((c) => `[${c.at}]${c.speaker ? ` ${c.speaker}:` : ""} ${c.text}`).join("\n");
}

/** `00:12:40.120` → `12:40`; `01:02:03.000` → `1:02:03`. */
function shortTime(value: string): string {
  const [h = "0", m = "0", s = "0"] = value.replace(",", ".").split(".")[0]?.split(":") ?? [];
  const parts = value.split(":").length === 2 ? ["0", h, m] : [h, m, s];
  const hours = Number(parts[0]);
  return hours > 0 ? `${hours}:${parts[1]}:${parts[2]}` : `${parts[1]}:${parts[2]}`;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#x") || name.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16) || 32);
    }
    if (name.startsWith("#")) return String.fromCodePoint(Number(name.slice(1)) || 32);
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function stripTags(text: string): string {
  return decodeEntities(text.replace(/<[^>]*>/g, ""));
}

/** An HTML page's readable text: no scripts, styles or navigation; blocks on their own lines. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").trim();
  const main = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? /<body[\s\S]*<\/body>/i.exec(html)?.[0];
  const body = (main ?? html)
    .replace(/<(script|style|noscript|svg|nav|footer|header|template)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<(h[1-6])[^>]*>/gi, "\n\n## ")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|table|ul|ol|blockquote|pre)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<t[dh][^>]*>/gi, " | ");
  const text = stripTags(body)
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n");
  return { title, text };
}

/** A Word document's text: paragraphs on their own lines, list items and table cells kept apart. */
export function docxToText(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" });
  } catch {
    throw new Error("This isn't a Word document that can be read (.docx)");
  }
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("This Word document has no text");
  const doc = strFromU8(xml);
  return decodeEntities(
    doc
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br[^>]*\/>/g, "\n")
      .replace(/<w:numPr>/g, "- ")
      .replace(/<\/w:tc>/g, " | ")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

/** Read a file the person added by its name: Word, captions, HTML, or plain text. */
export function fileToText(name: string, bytes: Uint8Array): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "docx") return docxToText(bytes);
  if (["doc", "pdf", "pptx", "xlsx", "msg"].includes(ext)) {
    throw new Error(`.${ext} files can't be read yet: save it as .docx or text, or paste its text`);
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (text.includes("\u0000")) throw new Error("This file isn't text");
  if (ext === "vtt" || ext === "srt") return captionsToText(text);
  if (ext === "html" || ext === "htm") return htmlToText(text).text;
  return text;
}
