import { z } from "zod";

/**
 * Prompts for Product Studio's utility-model jobs, and the parsing of their answers. Each job
 * asks for one JSON object and nothing else; `parseJsonObject` finds it even inside a fence or
 * after a line of prose, and the caller validates it with a schema.
 */

/** The first JSON object in a model's answer, or null. */
export function parseJsonObject(text: string | null): unknown {
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

export const VISION_SYSTEM = [
  "You are a product lead helping write a product vision.",
  "Answer with one JSON object and nothing else.",
].join(" ");

/** What the vision job answers. */
export const VisionAnswer = z.object({
  statement: z.string().trim().min(1).max(4_000),
  goals: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(200),
        outcome: z.string().trim().max(1_000).default(""),
        fromSentence: z.string().trim().max(1_000).nullable().default(null),
      }),
    )
    .min(1)
    .max(12),
});
export type VisionAnswer = z.infer<typeof VisionAnswer>;

export function visionPrompt(paragraph: string): string {
  return [
    "Turn this paragraph into a product vision.",
    "",
    "Write:",
    '- "statement": one or two plain sentences on who the product is for and what it does for them.',
    '- "goals": three to six goals. Each has a short "title" (a few words), an "outcome" that says how anyone would know it was met (measurable where the paragraph allows), and "fromSentence", the sentence of the paragraph it comes from, copied exactly (null if it comes from several).',
    "Don't invent facts the paragraph doesn't support. Keep two goals apart only when they differ.",
    "",
    'Answer as {"statement": "...", "goals": [{"title": "...", "outcome": "...", "fromSentence": "..."}]}.',
    "",
    "Paragraph:",
    '"""',
    paragraph,
    '"""',
  ].join("\n");
}
