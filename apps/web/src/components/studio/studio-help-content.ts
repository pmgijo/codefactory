import type { PhaseKey } from "./studio-steps";

/**
 * The words of Product Studio's Help panel: the whole flow from Discovery to Backlog, and the
 * terms it uses, in plain words. Static text; each step says what starts it, what the agents do
 * and what is the person's to decide.
 */

export interface HelpStep {
  key: PhaseKey;
  title: string;
  /** One line: what this step is for. */
  gist: string;
  starts: string;
  agents: string[];
  you: string[];
}

export const HELP_STEPS: HelpStep[] = [
  {
    key: "understand",
    title: "Discovery",
    gist: "What the product is for, what the new app already does, and what the old app did.",
    starts:
      "You add the vision, your sources (documents, notes, requests) and, when you are replacing an app, the old app's code on Current apps. Reading the new app's code starts from Current apps too.",
    agents: [
      "Read the new app's code area by area and write down each capability, named by the job its code does, with the code places that do it (main code, or supporting code such as screens and stubs).",
      "When capabilities in different areas share a name, decide whether they are one job with code in several places, or different jobs that need different names (reconcile).",
      "Put the read on the capability map, grouped into areas.",
      "Read the old app's code into modules, features and rules.",
      "Once both apps are read, match each old feature to the new capability that does the same job. A second look searches the new app's code for features left over.",
      "Tag what both apps do with the product and journey it serves, or as shared, so you can focus on one part of a larger business.",
    ],
    you: [
      "Answer the matches and tags the agents weren't sure of. Each comes with their best guess picked in advance.",
      "Choose a focus (a product or journey) if you only build part of the business. It only filters.",
    ],
  },
  {
    key: "parity",
    title: "Gap analysis",
    gist: "Does the new app do what the old one did? Each capability's old rules against its new code.",
    starts:
      "You press Compare. Recompare checks everything again, and Retry runs only the capabilities that failed.",
    agents: [
      "First sort the old rules that have no kind yet into business rules and technical ones (tests, mocks, settings), so only rules that matter are checked. This shows as Preparing, with its own count, and is saved batch by batch.",
      "Then, for each capability, check its old rules against the new app's code for it: main code first, then supporting code. Each part is saved as soon as it finishes, so a stop or restart keeps it.",
      "Give each rule a result: matches, different, missing, or unsure.",
    ],
    you: [
      "Read the heat map: each box is a capability, coloured by its results. Boxes that pulse are being compared right now.",
      "Mark old features that don't apply as not applicable, and check the ones listed under Check these after a capability was split.",
      "Press Retry for capabilities that couldn't finish.",
    ],
  },
  {
    key: "compare",
    title: "Plan",
    gist: "What's worth building to reach the target, from the gaps, the vision and your sources.",
    starts: "You start a synthesis on Plan. Break down runs it for one capability.",
    agents: [
      "A panel of specialist agents debates the map over all the evidence and the code.",
      "They break each capability that is partly built or missing into epics and stories.",
      "Related changes are joined, and the result becomes one set of proposed changes, so ten sources never mean ten reworks.",
    ],
    you: [
      "Nothing yet: the proposals wait for you in Decisions. On an empty map they go straight in.",
    ],
  },
  {
    key: "decide",
    title: "Decisions",
    gist: "You say yes or no to each proposed change. Nothing on the map changes until you accept.",
    starts:
      "A finished synthesis. Questions come first, then the most valuable gaps, then the rest by area.",
    agents: [
      "Propose each change with its reasons and evidence, grouped by area and ranked by value.",
      "Nothing is accepted on its own: every change waits for a person.",
    ],
    you: [
      "Accept, edit and accept, or reject each change. A and R on the keyboard do the same, and J and K move.",
      "Accept or reject a whole group in one go, always after seeing how many it holds.",
      "Answer “Is this really built?” where the code calls something built but you aren't sure.",
    ],
  },
  {
    key: "build",
    title: "Backlog",
    gist: "What you accepted, as epics and stories, ready to be built.",
    starts: "Accepting changes in Decisions adds their stories here.",
    agents: ["Nothing new: the backlog is what you accepted."],
    you: [
      "See it as a heatmap or a list, and search both for a word such as LMI.",
      "Send what you accepted to be built.",
    ],
  },
];

/** The words people ask about, in plain words. */
export const HELP_TERMS: { term: string; means: string }[] = [
  {
    term: "Old app",
    means: "The app being replaced. Its code holds features, and each feature has rules.",
  },
  {
    term: "New app",
    means: "The modernised app. The question is which old rules it doesn't do yet.",
  },
  {
    term: "Rule",
    means: "One thing the old app does, such as “decline if the debt ratio is over 6”.",
  },
  { term: "Feature", means: "A group of old rules that do one thing for the user." },
  { term: "Capability", means: "One job the new app does, such as “Run credit assessment”." },
  { term: "Area", means: "A group of capabilities, such as “Loan credit assessment”." },
  {
    term: "Capability map",
    means: "All the areas and their capabilities, with the work for each.",
  },
  {
    term: "Code read",
    means: "Agents reading the new app's code area by area. The capability list comes from it.",
  },
  {
    term: "Main and supporting code",
    means: "Main code does the job; supporting code is screens, stubs, settings and the like.",
  },
  {
    term: "Reconcile",
    means:
      "Deciding, for a name that comes up in several areas, whether it is one job or different jobs that need different names.",
  },
  {
    term: "Map refresh",
    means:
      "Putting the map in line with a reconciled read, without reading again. A renamed capability keeps its work. There's no button for it yet.",
  },
  {
    term: "Matching",
    means:
      "Picking, for each old feature, the new capability that does the same job. That is how old rules end up under a capability.",
  },
  { term: "Re-match", means: "Matching again. It starts by itself when either app is read again." },
  {
    term: "Scope tags",
    means: "The product and journey something serves, or shared. They let you focus on one part.",
  },
  {
    term: "Rule kind",
    means: "Whether a rule is business or technical. Only business rules are compared.",
  },
  {
    term: "Compare",
    means: "For each capability, checking its old rules against the new app's code for it.",
  },
  { term: "Re-compare", means: "Comparing again, for everything or only what failed (Retry)." },
  { term: "Gap", means: "An old rule the new app doesn't do, or does differently." },
  {
    term: "Synthesis",
    means: "The agents' debate on Plan that turns gaps and evidence into proposed changes.",
  },
  {
    term: "Epic and story",
    means: "A piece of work and the smaller steps in it, as they go into the backlog.",
  },
];
