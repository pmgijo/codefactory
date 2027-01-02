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

/** How a lead lists the choices it made itself, in place of asking the person. */
const ANSWERS =
  '"answers" in the decision lists the open choices you made that the product owner might wonder about, each {"question": "in plain words, ending with a question mark", "answer": "what you chose, in one sentence", "why": "a few words"}; leave it empty when there were none.';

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
    '- "points": specific changes: what to add, merge, split, rename or drop, and why.',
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
    'Answer with the same JSON shape as the brief asks, plus "decision": {"agreed": "the outcome in one plain sentence for the product owner, in the third person, such as \'Added a story for refunds, because the policy requires them\' (never \'I\'; leave it empty when nothing changed)", "disagreed": "", "answers": []} and "open": [{"who": the specialist ("experience", "policy", "codebase" or "users"), "concern": "a concern you did not take, and why"}]. Leave "open" empty when you took every point.',
    ANSWERS,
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
    'For a concern you still hold, "kind" says who can settle it: "revise" when the lead could fix it by changing the draft (say how in "points"), "human" only when a wrong guess would cost the business and only the product owner can know the answer: money, law or policy, who may do what, a promise to customers, or sources that conflict. Never "human": sort order, page size, wording, layout, whether to add an extra feature, scope the brief leaves out, or how to build or secure it; those are "revise" with a sensible default, or "minor", "minor" when it is worth noting but shouldn\'t hold anything up. Use "human" sparingly: the panel should settle what it can.',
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
    "First check each concern again: if a sensible default exists that could be changed later without harm (a sort order, a page size, an extra feature, a technical choice), choose it, put it in the answer and raise no question. List that choice under answers. Ask only where a wrong guess costs money, breaks a law or policy, gives someone the wrong access or breaks a promise. Usually that is no question at all.",
    ANSWERS,
    "Write each question, its context and its options for the person who runs the organisation, who does not know the code: say who could see or do what, under 25 words an option, with no terms such as clause, scope, endpoint or defect. Every option must be something they can choose today; waiting is not an option.",
    'Answer with the same JSON shape as the brief asks, plus "decision": {"agreed": "the outcome in one plain sentence for the product owner, in the third person (never \'I\')", "disagreed": "what is left for the product owner and why", "answers": []} and "disputes": [] when nothing is left to ask, else the decisions only the product owner can make: {"title": "the question, asked plainly in under 70 characters and ending with a question mark, such as \'Where should provider keys live?\', with no story or epic numbers", "risk": what a wrong answer puts at risk ("money", "law", "access" or "promise"; with none of these, do not ask), "context": "one or two sentences: what happens today, and why the answer matters", "positions": 2 to 4 different options [{"who": "lead" or the specialist who proposes it, "says": "the option, with its one-line reason", "recommended": true on the one you would choose}]}.',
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
