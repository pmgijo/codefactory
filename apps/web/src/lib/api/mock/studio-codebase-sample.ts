import type { StudioAppProfile, StudioCodebase } from "@codefactory/contracts";

const item = (name: string, at: string) => ({ name, at });

/** A current-state map of two apps, for the mock client. */
export function sampleCodebase(at: string): {
  codebase: StudioCodebase;
  appProfiles: StudioAppProfile[];
} {
  const usage = { calls: 1, inputTokens: 18_000, outputTokens: 2_100, costUsd: 0.04 };
  const profile = (p: Partial<StudioAppProfile> & { module: string }): StudioAppProfile => ({
    status: "done",
    hash: "abc123",
    purpose: "",
    features: [],
    screens: [],
    endpoints: [],
    entities: [],
    integrations: [],
    dependsOn: [],
    terms: [],
    files: 120,
    usage,
    error: null,
    at,
    ...p,
  });
  return {
    appProfiles: [
      profile({
        module: "apps/valuation",
        purpose: "Orders property valuations from panel valuers and records their results.",
        features: [
          item("Order a valuation for a loan application", "apps/valuation/src/order.ts:24"),
          item("Receive and store the valuer's report", "apps/valuation/src/report.ts:12"),
        ],
        screens: [item("Valuation status", "apps/valuation/src/pages/status.tsx:8")],
        endpoints: [item("POST /valuations", "apps/valuation/src/routes.ts:31")],
        entities: [item("Valuation", "apps/valuation/src/db/valuation.ts:5")],
        integrations: [item("Valuer panel API", "apps/valuation/src/panel-client.ts:10")],
        dependsOn: ["apps/application"],
        terms: ["valuation", "valuer", "LVR"],
      }),
      profile({
        module: "apps/application",
        purpose: "Captures a home loan application and tracks it to approval.",
        features: [item("Start and save a loan application", "apps/application/src/apply.ts:40")],
        screens: [item("Application form", "apps/application/src/pages/form.tsx:15")],
        endpoints: [item("POST /applications", "apps/application/src/routes.ts:22")],
        entities: [item("Application", "apps/application/src/db/application.ts:7")],
        terms: ["application", "borrower"],
      }),
    ],
    codebase: {
      status: "done",
      how: "pnpm workspace apps",
      units: 2,
      reused: 0,
      refreshed: 2,
      step: null,
      error: null,
      usage: { calls: 3, inputTokens: 41_000, outputTokens: 5_800, costUsd: 0.09 },
      startedAt: at,
      finishedAt: at,
      asIs: [
        {
          name: "Origination",
          capabilities: [
            {
              name: "Capture a loan application",
              summary: "Borrowers start, save and submit an application.",
              units: ["apps/application"],
              at: ["apps/application/src/apply.ts:40"],
            },
          ],
        },
        {
          name: "Valuation",
          capabilities: [
            {
              name: "Order a valuation",
              summary: "Orders a valuation from the panel and records the report.",
              units: ["apps/valuation"],
              at: ["apps/valuation/src/order.ts:24", "apps/valuation/src/report.ts:12"],
            },
          ],
        },
      ],
    },
  };
}
