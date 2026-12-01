import { type FactoryPlan, FactoryPlanSubmission, storedPlan } from "@codefactory/contracts";

/**
 * The mock client's planned feature (§10.1 Parts): "Product search with filters" (#139), built in
 * three parts on draft PR #57. Part 1 is approved, Part 2 is in review, Part 3 is next.
 */

/** The demo item built in planned parts. */
export const PLAN_DEMO_ITEM = "fw-5";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** Its criteria, which the plan refers to as C1, C2, C3. */
export const PLAN_DEMO_CRITERIA = [
  "Search returns products whose name or description matches",
  "Filters by category and price narrow the results",
  "An empty search shows the most popular products",
];

/** The demo plan, mid-build. */
export function demoPlan(): FactoryPlan {
  const plan = storedPlan(
    FactoryPlanSubmission.parse({
      parts: [
        {
          title: "Search index and query",
          summary: "Index product names and descriptions and query them.",
          criteria: ["C1", "C3"],
          proof: [
            { criterion: "C1", how: "search.test.ts: matches on name and description" },
            { criterion: "C3", how: "search.test.ts: an empty query returns the top products" },
          ],
          expectedFiles: ["src/search/index.ts", "src/search/query.ts"],
        },
        {
          title: "Filters",
          summary: "Category and price filters on the query.",
          criteria: ["C2"],
          proof: [{ criterion: "C2", how: "filters.test.ts: each filter narrows the results" }],
        },
        {
          title: "Search page",
          summary: "The search box and filter controls on the storefront.",
          criteria: ["C1", "C2"],
          proof: [
            { criterion: "C1", how: "search-page.test.tsx: typing shows matches" },
            { criterion: "C2", how: "search-page.test.tsx: the filters apply" },
          ],
        },
      ],
    }),
    PLAN_DEMO_CRITERIA,
    minutesAgo(240),
  );
  const [first, second, third] = plan.parts;
  if (!first || !second || !third) return plan;
  return {
    ...plan,
    phase: "building",
    current: 1,
    parts: [
      {
        ...first,
        state: "approved",
        sentAt: minutesAgo(200),
        sends: 1,
        rounds: 1,
        approvedHead: "4f2a9c1",
        approvedAt: minutesAgo(90),
      },
      { ...second, state: "review", baseHead: "4f2a9c1", sentAt: minutesAgo(80), sends: 1 },
      third,
    ],
  };
}
