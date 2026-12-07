import type {
  BriefCitation,
  BriefIssuePreview,
  BriefRequirement,
  BriefWorkItem,
  RequirementsBrief,
  RequirementsDraft,
} from "@codefactory/contracts";

/**
 * The approved requirements as a Markdown document (§12.9), written to
 * `.codefactory/requirements/<slug>.md`, and work items as issue text. Only accepted requirements
 * and answered questions go into the document; what was left out is listed as out of scope.
 */

const PRIORITY = { must: "Must", should: "Should", could: "Could", wont: "Won't" } as const;

function cite(sources: BriefCitation[], brief: RequirementsBrief): string {
  if (sources.length === 0) return "";
  const titles = new Map(brief.sources.map((s) => [s.id, s.title]));
  const parts = sources.map((c) => {
    const where = c.at ? `, ${c.at}` : "";
    return `${titles.get(c.sourceId) ?? c.sourceId}${where}`;
  });
  return `Sources: ${[...new Set(parts)].join("; ")}`;
}

function requirementBlock(r: BriefRequirement, brief: RequirementsBrief): string[] {
  const meta = [
    PRIORITY[r.priority],
    r.kind === "functional" ? "functional" : `non-functional (${r.category})`,
    r.fit !== "unknown" ? r.fit : null,
    r.basis === "inferred" ? "inferred, confirmed" : null,
  ].filter(Boolean);
  return [
    `### ${r.id}. ${r.title}`,
    "",
    `*${meta.join(" · ")}*`,
    "",
    r.statement,
    ...(r.rationale ? ["", `Why: ${r.rationale}`] : []),
    ...(r.acceptance.length
      ? ["", "Acceptance criteria:", ...r.acceptance.map((a) => `- ${a}`)]
      : []),
    ...(r.codeRefs.length ? ["", `Code: ${r.codeRefs.map((c) => `\`${c}\``).join(", ")}`] : []),
    ...(r.dependsOn.length ? ["", `Depends on: ${r.dependsOn.join(", ")}`] : []),
    ...(r.comment ? ["", `Note: ${r.comment}`] : []),
    ...(r.sources.length ? ["", cite(r.sources, brief)] : []),
    "",
  ];
}

/** The document for the project. */
export function requirementsDocument(brief: RequirementsBrief, draft: RequirementsDraft, at: Date) {
  const accepted = draft.requirements.filter(
    (r) => r.status === "accepted" && r.priority !== "wont",
  );
  // Out of scope: what people put there, and what they accepted as "won't" for this release.
  const left = draft.requirements.filter(
    (r) => r.status === "out_of_scope" || (r.status === "accepted" && r.priority === "wont"),
  );
  const functional = accepted.filter((r) => r.kind === "functional");
  const quality = accepted.filter((r) => r.kind === "non_functional");
  const answered = draft.questions.filter((q) => q.answer);
  const open = draft.questions.filter((q) => !q.answer);
  const notes = (kind: string) => draft.notes.filter((n) => n.kind === kind);
  const list = (items: string[]) => items.map((i) => `- ${i}`);
  const section = (title: string, body: string[]) =>
    body.length ? [`## ${title}`, "", ...body, ""] : [];

  return [
    "---",
    `title: ${JSON.stringify(brief.title)}`,
    `approved: ${at.toISOString()}`,
    `round: ${draft.round}`,
    `sources: ${brief.sources.length}`,
    "---",
    "",
    `# ${brief.title}`,
    "",
    draft.summary,
    "",
    ...section("Problem", [draft.problem]),
    ...section(
      "Goals",
      draft.goals.map(
        (g) => `- **${g.id}** ${g.text}${g.measure ? ` (measure: ${g.measure})` : ""}`,
      ),
    ),
    ...section(
      "Stakeholders",
      draft.stakeholders.map(
        (s) =>
          `- **${s.name}**${s.role ? `, ${s.role}` : ""}${s.interest ? `: ${s.interest}` : ""}`,
      ),
    ),
    ...section(
      "Scenarios",
      draft.scenarios.flatMap((s) => [`### ${s.id}. ${s.title} (${s.actor})`, "", s.narrative, ""]),
    ),
    ...section(
      "Functional requirements",
      functional.flatMap((r) => requirementBlock(r, brief)),
    ),
    ...section(
      "Quality requirements",
      quality.flatMap((r) => requirementBlock(r, brief)),
    ),
    ...section("In scope", list(draft.inScope)),
    ...section("Out of scope", [
      ...draft.outOfScope.map((o) => `- ${o.text}${o.reason ? ` (${o.reason})` : ""}`),
      ...left.map((r) => `- ${r.id}. ${r.title}`),
    ]),
    ...section("Decisions", list(notes("decision").map((n) => n.text))),
    ...section("Assumptions", list(notes("assumption").map((n) => n.text))),
    ...section(
      "Risks",
      notes("risk").map((n) => `- ${n.text}${n.mitigation ? ` Mitigation: ${n.mitigation}` : ""}`),
    ),
    ...section("Dependencies", list(notes("dependency").map((n) => n.text))),
    ...section("Constraints", list(notes("constraint").map((n) => n.text))),
    ...section(
      "Answered questions",
      answered.map((q) => `- **${q.id}** ${q.text}\n  ${q.answer}`),
    ),
    ...section(
      "Open questions",
      open.map((q) => `- **${q.id}** ${q.text}${q.owner ? ` (${q.owner})` : ""}`),
    ),
    ...section(
      "In the code today",
      draft.codeFindings.map((f) => `- \`${f.path}\`: ${f.note}`),
    ),
    ...section(
      "Glossary",
      draft.glossary.map((g) => `- **${g.term}**: ${g.meaning}`),
    ),
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()
    .concat("\n");
}

/** The issue a work item becomes, as it will be sent. */
export function issuePreview(
  brief: RequirementsBrief,
  item: BriefWorkItem,
  target: "github" | "jira",
  opts: { issueType?: string; parentKey?: string | null } = {},
): BriefIssuePreview {
  const reqs = brief.draft?.requirements.filter((r) => item.requirementIds.includes(r.id)) ?? [];
  const doc = brief.approval?.path;
  const body = [
    item.description,
    "",
    "## Requirements",
    "",
    ...reqs.map((r) => `- **${r.id}** ${r.title}: ${r.statement}`),
    ...(item.acceptance.length
      ? ["", "## Acceptance criteria", "", ...item.acceptance.map((a) => `- [ ] ${a}`)]
      : []),
    ...(item.dependsOn.length ? ["", `Depends on: ${item.dependsOn.join(", ")}`] : []),
    "",
    `Size: ${item.size}. From the requirements brief "${brief.title}"${doc ? ` (\`${doc}\`)` : ""}, item ${item.id}.`,
  ].join("\n");
  const type =
    target === "jira"
      ? item.kind === "epic"
        ? "Epic"
        : item.kind === "task"
          ? "Task"
          : (opts.issueType ?? "Story")
      : item.kind;
  return {
    itemId: item.id,
    target,
    type,
    title: item.title,
    body,
    parentKey: opts.parentKey ?? null,
  };
}
