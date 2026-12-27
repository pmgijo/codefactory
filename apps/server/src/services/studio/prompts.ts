/**
 * Prompts for Product Studio's utility-model jobs, and the parsing of their answers. Each job
 * asks for one JSON object and nothing else; `parseJsonObject` finds it even inside a fence or
 * after a line of prose, and the caller validates it with a schema.
 */

/** The first JSON object in a model's answer, or null. */
export function parseJsonObject(text: string | null): unknown {
  if (!text) return null;
  // The answer may come fenced, or with prose (and braces) around it: try the fenced block, then
  // each opening brace in turn up to the last closing one, and take the first that parses.
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1] ?? "");
  for (const body of [...fenced, text]) {
    const end = body.lastIndexOf("}");
    let start = body.indexOf("{");
    for (let tries = 0; start >= 0 && start < end && tries < 40; tries++) {
      try {
        const value: unknown = JSON.parse(body.slice(start, end + 1));
        if (value && typeof value === "object" && !Array.isArray(value)) return value;
      } catch {
        // not this brace; try the next
      }
      start = body.indexOf("{", start + 1);
    }
  }
  return null;
}

export const VISION_SYSTEM = [
  "You are a product lead writing a project's vision file.",
  "Answer with the file's Markdown and nothing else.",
].join(" ");

/** The Markdown of a vision answer, without a code fence around it; null when there is none. */
export function visionMarkdown(text: string | null): string | null {
  if (!text) return null;
  const fenced = /```(?:markdown|md)?\s*\n([\s\S]*?)```/i.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.search(/^#\s/m);
  return start < 0 ? null : `${body.slice(start).trim()}\n`;
}

/** The prompt that turns the person's paragraph into the vision file. */
export function visionPrompt(
  paragraph: string,
  current: { exists: boolean; contents: string },
): string {
  return [
    "Rewrite this project's vision file from the person's paragraph below.",
    "",
    "Keep the file's shape: a `# Vision` heading, one or two plain sentences on who the product is for and what it does for them, then these `##` sections with `-` bullets:",
    "- Goals: three to six goals, each a short phrase with how anyone would know it was met (measurable where the paragraph allows).",
    "- Target users: who uses it and what they need.",
    "- Principles: how the work should be done.",
    "- Out of scope: what must never be proposed.",
    "- Quality bar: what every change must meet.",
    "- Protected areas: paths (globs in backticks) and topics that always need a person.",
    "",
    "Take goals, users and scope from the paragraph. Keep what the current file says where the paragraph doesn't change it, and keep its protected areas, principles and quality bar unless the paragraph says otherwise. Don't invent facts the paragraph doesn't support.",
    "",
    "Paragraph:",
    '"""',
    paragraph,
    '"""',
    "",
    current.exists ? "The current file:" : "There's no vision file yet. This is the template:",
    '"""',
    current.contents.slice(0, 20_000),
    '"""',
  ].join("\n");
}
