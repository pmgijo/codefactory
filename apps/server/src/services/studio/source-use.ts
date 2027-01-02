import type {
  StudioDoc,
  StudioEvidence,
  StudioSource,
  StudioSourceUse,
} from "@codefactory/contracts";

/**
 * What the person added a source for, and so how Studio uses it: needs and rules can point at a
 * gap; a style guides how the work looks and reads, down to the builder; background only informs.
 */

const READ: Record<StudioSourceUse, string> = {
  needs:
    "List what this source says that matters for building the product: requirements, business rules (with their clause or section), users' pain points, goals and facts.",
  rules:
    'This source holds rules the product must follow. List each rule on its own, with its clause or section, as kind "rule"; say what must or must not happen. Leave out everything that isn\'t a rule.',
  style:
    "This source is a reference for how the product should look, read and behave. List what to follow, as kind \"fact\": layout, navigation, colours, type, components, tone of voice, wording. Its topics and features are not things the product needs: leave them out. List only what the text shows; don't guess at what it can't show, such as colours nobody names.",
  background:
    'This source is background, to understand the people and the business. List the facts that help, as kind "fact". Nothing in it is a request.',
};

const LABEL: Record<StudioSourceUse, string> = {
  needs: "what people need",
  rules: "rules to follow",
  style: "a style to follow",
  background: "background only",
};

/** How to read a source, for the prompt that turns it into findings. */
export function readingFor(source: Pick<StudioSource, "use" | "useNote">): string {
  return [
    READ[source.use],
    source.useNote
      ? `The person who added it says what it is for: "${source.useNote}". Follow that.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Whether a finding can point at a gap: not when its source is there for style or background. */
export function canAsk(doc: StudioDoc): (e: StudioEvidence) => boolean {
  const quiet = new Set(
    doc.sources.filter((s) => s.use === "style" || s.use === "background").map((s) => s.id),
  );
  return (e) => !quiet.has(e.sourceId);
}

const claimsOf = (doc: StudioDoc, source: StudioSource, max: number) => {
  const dismissed = new Set(doc.dismissed);
  return doc.evidence
    .filter((e) => e.sourceId === source.id && !dismissed.has(e.id))
    .slice(0, max)
    .map((e) => `- ${e.claim}`);
};

/** What each source is for, and what style and background sources say, for the panel's briefs. */
export function sourceUses(doc: StudioDoc): string {
  const read = doc.sources.filter((s) => s.kind !== "legacy" && s.kind !== "site");
  if (read.length === 0) return "";
  return [
    "## What each source is for",
    ...read.map((s) => `- ${s.title}: ${LABEL[s.use]}${s.useNote ? ` ("${s.useNote}")` : ""}`),
    ...read
      .filter((s) => s.use === "style" || s.use === "background")
      .flatMap((s) => [
        "",
        s.use === "style"
          ? `### Style to follow, from ${s.title}: shapes how the work is done, never a gap by itself`
          : `### Background, from ${s.title}: helps you understand, never a gap by itself`,
        ...claimsOf(doc, s, 25),
      ]),
    "",
  ].join("\n");
}

/** The style a handed story follows, for whoever builds it; empty with no style source. */
export function styleLines(doc: StudioDoc): string[] {
  return doc.sources
    .filter((s) => s.use === "style" && s.kind !== "legacy" && s.kind !== "site")
    .slice(0, 3)
    .flatMap((s) => [
      `- ${s.title}${s.useNote ? `: ${s.useNote}` : ""}${s.url ? ` (${s.url})` : s.path ? ` (\`${s.path}\`)` : ""}`,
      ...claimsOf(doc, s, 10).map((l) => `  ${l}`),
    ]);
}
