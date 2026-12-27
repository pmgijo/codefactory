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

export const SCAN_SYSTEM = [
  "You are a product analyst mapping what a software product does and what it still needs.",
  "Answer with one JSON object and nothing else.",
].join(" ");

const ScanStory = z.object({
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(4_000).default(""),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(1_000)).max(12).default([]),
});
const ScanEpic = z.object({
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(4_000).default(""),
  source: z
    .object({
      kind: z.enum(["goal", "source", "code"]).catch("code"),
      ref: z.string().nullable().default(null),
      label: z.string().trim().max(300).default(""),
    })
    .default({ kind: "code", ref: null, label: "" }),
  stories: z.array(ScanStory).max(20).default([]),
});
const ScanCapability = z.object({
  name: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(2_000).default(""),
  state: z.enum(["built", "partial", "missing"]).catch("partial"),
  gap: z
    .object({
      impact: z.enum(["high", "medium", "low"]).catch("medium"),
      line: z.string().trim().min(1).max(1_000),
      goalId: z.string().nullable().default(null),
    })
    .nullable()
    .default(null)
    .catch(null),
  epics: z.array(ScanEpic).max(20).default([]),
});

/** What the scan job answers. */
export const ScanAnswer = z.object({
  summary: z.string().trim().max(2_000).default(""),
  domains: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        summary: z.string().trim().max(2_000).default(""),
        capabilities: z.array(ScanCapability).max(40).default([]),
      }),
    )
    .max(30),
});
export type ScanAnswer = z.infer<typeof ScanAnswer>;

export interface ScanPromptInput {
  /** The vision file's text (capped) and its goals, numbered. */
  vision: { text: string; goals: { id: string; title: string }[] } | null;
  sources: { id: string; title: string; text: string }[];
  outline: { paths: string[]; readme: string; truncated: boolean };
  /** Domain and capability names already on the map, to keep them stable. */
  known: { domain: string; capabilities: string[] }[];
  focus: string;
}

export function scanPrompt(input: ScanPromptInput): string {
  const { vision, sources, outline, known, focus } = input;
  return [
    "Map this product as domains, each with capabilities, and propose the work that's missing.",
    "",
    "Rules:",
    "- A domain is a business area (such as Valuation or Settlement). A capability is something the product does for its users within it.",
    '- For each capability judge "state" from the code outline: "built" (the code clearly does it), "partial", or "missing".',
    '- For a capability that is partial or missing, give "gap": "impact" ("high", "medium", "low"; high when it holds back a vision goal most), "line" (one sentence on what it holds back), and "goalId" (the goal\'s id, or null).',
    '- For partial or missing capabilities, propose epics. Each epic has a "source": kind "goal" (ref = the goal\'s id), "source" (ref = the source\'s id; label = the clause or section, such as "Credit policy 4.2.1"), or "code"; and its stories.',
    "- Each story is small enough for one pull request, with 2 to 5 acceptance criteria written so a test can check them.",
    "- Built capabilities need no epics. Don't invent policy rules the sources don't state.",
    known.length > 0
      ? "- Reuse these existing names where they still fit, exactly as written, so the map stays stable."
      : "",
    focus ? `- Scan only this area: ${focus}. Leave every other domain out.` : "",
    "",
    'Answer as {"summary": "two sentences on what you found", "domains": [{"name", "summary", "capabilities": [{"name", "summary", "state", "gap", "epics": [{"title", "summary", "source": {"kind", "ref", "label"}, "stories": [{"title", "summary", "acceptanceCriteria": ["..."]}]}]}]}]}.',
    "",
    "## Vision",
    vision
      ? [vision.text, "", "Goal ids:", ...vision.goals.map((g) => `- ${g.id}: ${g.title}`)].join(
          "\n",
        )
      : "No vision file yet: judge from the code and sources.",
    "",
    "## Sources",
    sources.length > 0
      ? sources
          .map((s) => `### ${s.id}: ${s.title}\n${s.text || "(couldn't be read)"}`)
          .join("\n\n")
      : "None.",
    "",
    known.length > 0 ? "## On the map already" : "",
    ...known.map((k) => `- ${k.domain}: ${k.capabilities.join(", ")}`),
    "",
    "## Code outline",
    outline.readme ? `README:\n${outline.readme}\n` : "",
    `Paths${outline.truncated ? " (first part only)" : ""}:`,
    outline.paths.join("\n"),
  ]
    .filter((l, i, all) => l !== "" || all[i - 1] !== "")
    .join("\n");
}
