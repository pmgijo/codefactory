import { describe, expect, it } from "vitest";
import { SecurityReportView } from "../src";

describe("the Security tab's report", () => {
  it("round-trips the report with the work on its findings, and defaults to none", () => {
    const report = { fetchedAt: "2026-12-06T10:00:00.000Z", sources: [] };
    expect(SecurityReportView.parse(report)).toEqual({ ...report, work: [] });
    const view = {
      ...report,
      work: [
        {
          source: "snyk",
          id: "SNYK-1",
          state: "left",
          itemId: "item-1",
          sessionId: null,
          title: "Snyk: batch",
          reason: "No fixed version yet",
        },
      ],
    };
    expect(SecurityReportView.parse(JSON.parse(JSON.stringify(view)))).toEqual(view);
    expect(
      SecurityReportView.safeParse({ ...view, work: [{ ...view.work[0], state: "busy" }] }).success,
    ).toBe(false);
  });
});
