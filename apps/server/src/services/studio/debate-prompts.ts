import type { StudioDebateTurn } from "@codefactory/contracts";

/**
 * The prompts of a synthesis debate: round 1 critiques, the revise, the answers to each revision
 * (rounds 2 and 3) and the settle.
 */

export const firstLine = (text: string) =>
  text
    .split("\n")
    .find((l) => l.trim())
    ?.slice(0, 1_000) ?? "";

export function critiquePrompt(
  who: string,
  lens: string,
  about: string,
  draft: string,
  material: string,
) {
  return [
    `You are ${who}. Your angle: ${lens}.`,
    "",
    `The lead analyst drafted this for "${about}". Critique it from your angle only:`,
    '- "verdict": "agree" (it holds up), "concern" (it needs changes) or "object" (it is wrong).',
    '- "line": one sentence with your main point.',
    '- "points": up to 8 specific changes: what to add, merge, split, rename or drop, and why.',
    '- "evidence": the ids of the evidence (in brackets below) your points rest on.',
    "Don't repeat the draft. Say plainly when the evidence doesn't cover something.",
    "",
    'Answer as {"verdict", "line", "points": ["..."], "evidence": ["..."]}.',
    "",
    "## The draft",
    draft,
    "",
    material,
  ].join("\n");
}

export function revisePrompt(brief: string, draft: string, critiques: StudioDebateTurn[]) {
  return [
    "You drafted the answer below, and the panel critiqued it. Revise it: take each point the evidence supports.",
    'Answer with the same JSON shape as the brief asks, plus "decision": {"agreed": "the outcome in one plain sentence for the product owner, in the third person, such as \'Added a story for refunds, because the policy requires them\' (never \'I\'; leave it empty when nothing changed)", "disagreed": ""} and "open": [{"who": the specialist ("experience", "policy", "codebase" or "users"), "concern": "a concern you did not take, and why"}]. Leave "open" empty when you took every point.',
    "",
    "## Your draft",
    draft,
    "",
    "## The panel's concerns",
    ...critiqueLines(critiques),
    "",
    "## The brief",
    brief,
  ].join("\n");
}

export function respondPrompt(
  who: string,
  lens: string,
  about: string,
  revised: string,
  open: { concern: string }[],
) {
  return [
    `You are ${who}. Your angle: ${lens}.`,
    "",
    `The lead analyst revised the draft for "${about}" after your critique, but didn't take these concerns of yours:`,
    ...open.map((o) => `- ${o.concern}`),
    "",
    'Read the revised draft. "verdict": "agree" if you can accept it now, else "concern" or "object". "line": one sentence on where you stand and why. "points": what would settle it.',
    'For a concern you still hold, "kind" says who can settle it: "revise" when the lead could fix it by changing the draft (say how in "points"), "human" only when the product owner has to decide (a business choice, information nobody has, or sources that conflict), "minor" when it is worth noting but shouldn\'t hold anything up. Use "human" sparingly: the panel should settle what it can.',
    "",
    'Answer as {"verdict", "kind", "line", "points": ["..."], "evidence": ["..."]}.',
    "",
    "## The revised draft",
    revised,
  ].join("\n");
}

export function settlePrompt(brief: string, revised: string, still: StudioDebateTurn[]) {
  return [
    "You revised the answer below, and some specialists still hold concerns only the product owner can settle. Settle the final answer for everything else: take a point if they convinced you, else keep yours.",
    'Answer with the same JSON shape as the brief asks, plus "decision": {"agreed": "the outcome in one plain sentence for the product owner, in the third person (never \'I\')", "disagreed": "what is left for the product owner and why"} and "disputes": one per decision the product owner has to make: {"title": "the question, asked plainly in under 70 characters and ending with a question mark, such as \'Where should provider keys live?\', with no story or epic numbers", "positions": 2 to 4 options [{"who": "lead" or the specialist who proposes it, "says": "the option, with its one-line reason"}]}.',
    "",
    "## Your revised answer",
    revised,
    "",
    "## Left for the product owner",
    ...critiqueLines(still),
    "",
    "## The brief",
    brief,
  ].join("\n");
}

function critiqueLines(critiques: StudioDebateTurn[]): string[] {
  return critiques.map(
    (c) =>
      `### ${c.who} (${c.verdict})\n${c.line}${c.points.map((p) => `\n- ${p}`).join("")}${c.evidence.length ? `\nEvidence: ${c.evidence.join(", ")}` : ""}`,
  );
}
