import type { BriefFinding, RequirementsBrief } from "@codefactory/contracts";

/**
 * Deterministic checks of a draft (§12.9), shown beside it before anyone approves: words that
 * make a requirement untestable, missing acceptance criteria or citations, musts nobody stated,
 * unanswered questions that block accepted requirements, and conflicts still open. No model call:
 * a person can see exactly why each finding is there.
 */

/** Words that make a requirement impossible to test, with what to say instead. */
const VAGUE: [RegExp, string][] = [
  [/\b(fast|quick(ly)?|responsive|performant)\b/i, "say how fast, as a number"],
  [/\b(user[- ]friendly|easy|simple|intuitive|seamless)\b/i, "say what the user can do, and how"],
  [/\b(appropriate(ly)?|adequate(ly)?|reasonable|suitable)\b/i, "say what counts as appropriate"],
  [/\b(etc\.?|and so on)\b/i, "list them all"],
  [/\band\/or\b/i, "say whether it's and, or, or either"],
  [/\b(robust|scalable|flexible|secure)\b/i, "say what it withstands or allows"],
  [/\b(as needed|if possible|where possible|as required)\b/i, "say when"],
  [/\b(minimi[sz]e|maximi[sz]e|optimi[sz]e)\b/i, "give a target"],
  [/\b(several|many|few)\b/i, "give a number"],
];

const GIVEN_WHEN_THEN = /\bgiven\b[\s\S]*\bwhen\b[\s\S]*\bthen\b/i;

export function briefFindings(brief: RequirementsBrief): BriefFinding[] {
  const draft = brief.draft;
  const out: BriefFinding[] = [];
  if (!draft) {
    if (brief.sources.length === 0) {
      out.push({ target: "brief", severity: "info", message: "Add sources to draft from." });
    }
    return out;
  }
  const sourceIds = new Set(brief.sources.map((s) => s.id));
  const live = draft.requirements.filter((r) => r.status === "proposed" || r.status === "accepted");

  for (const r of live) {
    const vague = VAGUE.find(([re]) => re.test(`${r.statement} ${r.acceptance.join(" ")}`));
    if (vague) {
      const word = vague[0].exec(`${r.statement} ${r.acceptance.join(" ")}`)?.[0];
      out.push({
        target: r.id,
        severity: "warn",
        message: `"${word}" can't be tested: ${vague[1]}.`,
      });
    }
    if (r.acceptance.length === 0) {
      out.push({
        target: r.id,
        severity: r.priority === "must" ? "block" : "warn",
        message: "No acceptance criteria.",
      });
    } else if (!r.acceptance.some((a) => GIVEN_WHEN_THEN.test(a))) {
      out.push({
        target: r.id,
        severity: "info",
        message: "Acceptance criteria aren't in Given / When / Then form.",
      });
    }
    if (r.basis === "stated" && r.sources.length === 0) {
      out.push({
        target: r.id,
        severity: "warn",
        message: "Marked as stated but cites no source.",
      });
    }
    const bad = r.sources.filter((s) => !sourceIds.has(s.sourceId)).map((s) => s.sourceId);
    if (bad.length) {
      out.push({
        target: r.id,
        severity: "warn",
        message: `Cites ${bad.join(", ")}, which isn't a source.`,
      });
    }
    if (r.basis === "inferred" && r.priority === "must" && r.status === "proposed") {
      out.push({
        target: r.id,
        severity: "warn",
        message: "A must that no source states: confirm it with the stakeholders.",
      });
    }
  }

  const accepted = new Set(
    draft.requirements.filter((r) => r.status === "accepted").map((r) => r.id),
  );
  for (const q of draft.questions) {
    if (q.answer) continue;
    const blocks = q.requirementIds.filter((id) => accepted.has(id));
    out.push({
      target: q.id,
      severity: blocks.length ? "block" : "info",
      message: blocks.length
        ? `Unanswered, and accepted ${blocks.join(", ")} depend on it.`
        : "Unanswered.",
    });
  }
  for (const c of draft.conflicts) {
    out.push({ target: c.id, severity: "warn", message: `Sources disagree: ${c.topic}.` });
  }
  const served = new Set(live.flatMap((r) => r.scenarioIds));
  for (const s of draft.scenarios) {
    if (!served.has(s.id)) {
      out.push({ target: s.id, severity: "info", message: "No requirement serves this scenario." });
    }
  }
  for (const g of draft.goals) {
    if (!g.measure) {
      out.push({ target: g.id, severity: "info", message: "No measure of success." });
    }
  }
  const undecided = draft.requirements.filter((r) => r.status === "proposed").length;
  if (undecided) {
    out.push({
      target: "brief",
      severity: "info",
      message: `${undecided} requirement${undecided === 1 ? "" : "s"} still to decide.`,
    });
  }
  return out;
}

/** True when nothing blocks approval. */
export function canApprove(findings: BriefFinding[]): boolean {
  return !findings.some((f) => f.severity === "block");
}
