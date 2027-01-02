import {
  type StudioDebateTurn,
  type StudioDoc,
  StudioDomain,
  type StudioEvidence,
  type StudioLegacyModule,
} from "@codefactory/contracts";

/** A sample backlog the mock's scan answers with, so the Backlog can be tried without a model. */
export function sampleBacklog(
  goalId: string | null,
  evidence: StudioEvidence[] = [],
): StudioDomain[] {
  const story = (id: string, title: string, criteria: string[]) => ({
    id,
    title,
    summary: "",
    acceptanceCriteria: criteria,
    status: "proposed" as const,
    issue: null,
    handedAt: null,
    jira: null,
    fromBrainstorm: false,
    evidence: [],
  });
  return StudioDomain.array().parse([
    {
      id: "d-valuation",
      name: "Valuation",
      summary: "Getting a property's value for the loan.",
      capabilities: [
        {
          id: "c-desktop",
          name: "Desktop valuation",
          summary: "",
          state: "built",
          gap: null,
          epics: [],
        },
        {
          id: "c-site",
          name: "Site visit",
          summary: "Booking a valuer to visit the property.",
          state: "missing",
          gap: { impact: "high", line: "Loans over $2m wait days for an emailed booking", goalId },
          evidence: evidence.map((e) => e.id),
          decision: {
            agreed:
              "Site visits are missing: the policy asks for one over $2m and the code has no booking. The panel split the work into flagging loans and booking slots.",
            disagreed:
              "The codebase analyst would reuse the desktop valuation queue instead of a new one.",
            runId: null,
          },
          epics: [
            {
              id: "e-book",
              title: "Book site visits in the app",
              summary: "",
              source: { kind: "source", ref: null, label: "Credit policy 4.2.1" },
              jira: null,
              review: null,
              stories: [
                story("s-flag", "Flag loans that need a site visit", [
                  "A $2.1m loan is flagged for a site visit",
                  "A $1.9m loan is not flagged",
                ]),
                story("s-slots", "Offer three visit slots to the broker", [
                  "Three slots in the next five working days are offered",
                  "Picking a slot holds it for 24 hours",
                ]),
              ],
            },
          ],
        },
      ],
    },
    {
      id: "d-serviceability",
      name: "Serviceability",
      summary: "Whether the borrower can afford the loan.",
      capabilities: [
        {
          id: "c-rental",
          name: "Rental income",
          summary: "",
          state: "partial",
          gap: {
            impact: "medium",
            line: "Rental income isn't buffered as the policy asks",
            goalId,
          },
          epics: [
            {
              id: "e-buffer",
              title: "Rental income buffer",
              summary: "",
              source: { kind: "goal", ref: goalId, label: "Same-day decisions" },
              jira: null,
              review: null,
              stories: [
                story("s-buffer", "Apply an 80% buffer to rental income", [
                  "Rental income of $1,000 counts as $800",
                ]),
              ],
            },
          ],
        },
      ],
    },
  ]);
}

/** A sample legacy module the mock's legacy scan answers with. */
export function sampleLegacy(module: string, at: string): StudioLegacyModule[] {
  return [
    {
      module,
      code: "VALUATION",
      scannedAt: at,
      features: [
        {
          id: "LF-VALUATION-01",
          name: "Site visit check",
          summary: "Decides when a valuer has to visit the property.",
          capabilityId: "c-site",
          capabilityName: "",
          code: [{ path: `${module}/Rules.java`, line: 12 }],
          treatment: null,
          retireReason: null,
          scope: null,
          epicId: null,
          suggestedCapabilityId: null,
          homeCheck: null,
          rules: [
            {
              id: "BR-VALUATION-001",
              statement: "Loans over $2,000,000 need a site visit",
              code: { path: `${module}/Rules.java`, line: 14 },
              status: "keep",
              newStatement: null,
              reason: null,
            },
            {
              id: "BR-VALUATION-002",
              statement: "Rural properties always need a site visit",
              code: { path: `${module}/Rules.java`, line: 18 },
              status: "keep",
              newStatement: null,
              reason: null,
            },
          ],
          steps: ["Open the loan", "Order a visit", "Pick a slot"],
          contractIds: ["CT-VALUATION-01"],
        },
      ],
      contracts: [
        {
          id: "CT-VALUATION-01",
          name: "Order valuation",
          system: "Valuer API",
          target: "POST /orders",
          code: { path: `${module}/ValuerClient.java`, line: 40 },
          fields: [
            {
              name: "type",
              type: "string",
              values: ["DESKTOP", "VISIT"],
              mapsFrom: "Rules.visit()",
            },
            { name: "loanId", type: "string", values: [], mapsFrom: "loan.id" },
          ],
        },
      ],
    },
  ];
}

/** Sample evidence for the mock: two claims from the first source, one from the code. */
export function sampleEvidence(doc: StudioDoc, at: string): StudioEvidence[] {
  const source = doc.sources[0]?.id ?? "code";
  return [
    {
      id: "ev-1",
      sourceId: source,
      location: "4.2.1",
      claim: "Valuations over $2m need a site visit.",
      kind: "rule",
      capabilityId: "c-site",
      at,
    },
    {
      id: "ev-2",
      sourceId: source,
      location: "Brokers",
      claim: "Brokers book visits by email and wait days.",
      kind: "pain",
      capabilityId: "c-site",
      at,
    },
    {
      id: "ev-3",
      sourceId: "code",
      location: "src/valuation.ts",
      claim: "Desktop valuations are ordered from the app.",
      kind: "code",
      capabilityId: "c-desktop",
      at,
    },
  ];
}

/** A sample debate for the mock's synthesis: the map, then the site visit breakdown. */
export function sampleDebate(at: string, evidence: StudioEvidence[]): StudioDebateTurn[] {
  const ids = evidence.map((e) => e.id);
  const turn = (
    id: string,
    step: StudioDebateTurn["step"],
    who: StudioDebateTurn["who"],
    about: string,
    line: string,
    extra: Partial<StudioDebateTurn> = {},
  ): StudioDebateTurn => ({
    id,
    step,
    round: 1,
    raw: "",
    who,
    about,
    capabilityId: about === "The map" ? null : "c-site",
    status: "done",
    verdict: null,
    concern: null,
    line,
    points: [],
    evidence: [],
    usage: { calls: 1, inputTokens: 7_000, outputTokens: 800, costUsd: 0.012 },
    at,
    endedAt: at,
    ...extra,
  });
  return [
    turn(
      "t1",
      "draft",
      "lead",
      "The map",
      "Two domains: Valuation (desktop built, site visit missing) and Serviceability (rental income partial).",
    ),
    turn(
      "t2",
      "critique",
      "experience",
      "The map",
      "Brokers need to see the visit booked, not only the loan flagged.",
      {
        verdict: "concern",
        points: ["Add broker status to site visits"],
        evidence: ids.slice(1, 2),
      },
    ),
    turn(
      "t3",
      "critique",
      "policy",
      "The map",
      "The $2m threshold is clause 4.2.1; the map should cite it.",
      { verdict: "agree", evidence: ids.slice(0, 1) },
    ),
    turn(
      "t4",
      "critique",
      "codebase",
      "The map",
      "Desktop valuation already has a queue that site visits can reuse.",
      { verdict: "concern", points: ["Reuse the desktop queue"], evidence: ids.slice(2, 3) },
    ),
    turn(
      "t5",
      "critique",
      "users",
      "The map",
      "As a loan officer I chase valuers by phone today.",
      { verdict: "agree" },
    ),
    turn(
      "t6",
      "agree",
      "lead",
      "The map",
      "Site visits stay a missing capability backed by 4.2.1; broker status goes into its breakdown.",
      { points: ["Still disputed: reusing the desktop queue."] },
    ),
  ];
}
