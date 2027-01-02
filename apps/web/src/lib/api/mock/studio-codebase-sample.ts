import type { StudioAppProfile, StudioCodebase, StudioDoc } from "@codefactory/contracts";
import type { z } from "zod";

const item = (name: string, at: string) => ({ name, at });

/** A current-state map of two apps, for the mock client. */
export function sampleCodebase(at: string): {
  codebase: StudioCodebase;
  appProfiles: StudioAppProfile[];
} {
  const usage = { calls: 1, inputTokens: 18_000, outputTokens: 2_100, costUsd: 0.04 };
  const profile = (p: Partial<StudioAppProfile> & { module: string }): StudioAppProfile => ({
    status: "done",
    folders: [],
    hash: "abc123",
    purpose: "",
    features: [],
    screens: [],
    endpoints: [],
    entities: [],
    unfinished: [],
    support: false,
    codeFiles: 40,
    filesRead: 40,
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
      scope: "whole",
      how: "pnpm workspace apps",
      units: 2,
      reused: 0,
      refreshed: 2,
      step: null,
      combiningSince: null,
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
              roles: [],
              unfinished: [],
              reconciled: null,
              alsoIn: [],
              renamedFrom: null,
              inherits: null,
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
              roles: [],
              unfinished: [],
              reconciled: null,
              alsoIn: [],
              renamedFrom: null,
              inherits: null,
            },
          ],
        },
      ],
    },
  };
}

/** An outline and two areas of it, for the mock client. */
export function sampleAreas(at: string): Pick<z.input<typeof StudioDoc>, "outline" | "areas"> {
  const folder = (path: string, files: number) => ({ path, files, lines: files * 90 });
  return {
    outline: {
      status: "done",
      apps: ["apps/valuation", "apps/application"],
      code: [folder("apps/valuation/src", 120), folder("apps/application/src", 210)],
      at,
    },
    areas: [
      { id: "area-1", kind: "area", name: "Valuations", code: ["apps/valuation/src"] },
      { id: "area-2", kind: "area", name: "Applications", code: ["apps/application/src"] },
      { id: "app-1", kind: "app", name: "apps/valuation", code: ["apps/valuation"] },
    ],
  };
}
