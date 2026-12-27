import type { StudioDomain, StudioLegacyModule } from "@codefactory/contracts";

/** A sample backlog the mock's scan answers with, so the Backlog can be tried without a model. */
export function sampleBacklog(goalId: string | null): StudioDomain[] {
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
  });
  return [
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
  ];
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
          epicId: null,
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
          contractIds: ["CT-VALUATION-01"],
        },
      ],
      contracts: [
        {
          id: "CT-VALUATION-01",
          name: "Order valuation",
          target: "Valuer API POST /orders",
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
