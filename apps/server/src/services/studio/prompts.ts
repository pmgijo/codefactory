import { STUDIO_VISION_READ_MAX } from "@codefactory/contracts";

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

/** What the vision is written from: the person's paragraph, or their brainstorm as text. */
export interface VisionSource {
  from: "paragraph" | "talk";
  text: string;
}

/** The prompt that turns what the person said into the vision file. */
export function visionPrompt(
  source: VisionSource,
  current: { exists: boolean; contents: string },
): string {
  const words = source.from === "talk" ? "brainstorm" : "paragraph";
  return [
    `Rewrite this project's vision file from the person's ${words} below.`,
    "",
    "Keep the file's shape: a `# Vision` heading, one or two plain sentences on who the product is for and what it does for them, then these `##` sections with `-` bullets:",
    `- Goals: one bullet for each thing someone must be able to do and each rule or message that matters, as many as the ${words} supports. Each says who can do what, with the limits, times and conditions given, clearly enough to check the code against: "Overdue reminders: a student gets an email the day after a loan is due." Never fold several into one general goal ("everyone stays informed").`,
    "- Target users: who uses it and what they need.",
    "- Principles: how the work should be done.",
    "- Out of scope: what must never be proposed.",
    "- Quality bar: what every change must meet, including anything the person wants everywhere in the product, such as working on a phone.",
    "- Protected areas: paths (globs in backticks) and topics that always need a person.",
    "",
    `Take goals, users and scope from the ${words}. Keep what the current file says where the ${words} doesn't change it, and keep its protected areas, principles and quality bar unless the ${words} says otherwise. Don't invent facts the ${words} doesn't support: where a goal was left general, keep it general rather than make up the detail.`,
    `Keep the person's own names for things. Never swap a word for a more specific or a different one ("their card" stays "their card", not "bank card"), and where what they said could mean two things, use their words rather than pick one.`,
    ...(source.from === "talk"
      ? [
          "In the brainstorm, a suggestion counts only when the person said yes to it or asked for the same thing themselves. Put those they said no to under Out of scope, and those for later there too, ending in (later). Leave out the ones not answered.",
          'The person\'s words are what follows "Person:". "Asked:" is a question put to them: read a short answer with it, but what the question assumes or offers as an example is not something they want unless the answer takes it up.',
        ]
      : []),
    `Keep the whole file under ${STUDIO_VISION_READ_MAX - 500} characters, by using fewer words rather than fewer goals.`,
    "",
    source.from === "talk" ? "Brainstorm:" : "Paragraph:",
    '"""',
    source.text,
    '"""',
    "",
    current.exists ? "The current file:" : "There's no vision file yet. This is the template:",
    '"""',
    current.contents.slice(0, 20_000),
    '"""',
  ].join("\n");
}
