import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { groupByArea, matchesSearch, slugFromInput } from "@/lib/context";
import { ContextPage } from "@/routes/context";
import { renderWithClient } from "./utils";

/** The context library page (§12.7): the documents by folder and "Try a brief". */

describe("context library", () => {
  it("turns what a person types into a slug", () => {
    expect(slugFromInput("Regulatory/AML & KYC/CDD Requirements.md")).toBe(
      "regulatory/aml-kyc/cdd-requirements",
    );
    expect(slugFromInput("/security//PII handling/")).toBe("security/pii-handling");
    expect(slugFromInput("../..")).toBe("");
  });

  it("lists documents by folder, flags reviews that are due and filters by search", async () => {
    const client = createMockClient();
    const { docs } = await client.context.library("p-storefront");
    expect(groupByArea(docs).map((g) => [g.area, g.docs.length])).toEqual([
      ["architecture", 1],
      ["regulatory", 1],
      ["security", 1],
    ]);
    expect(docs.filter((d) => matchesSearch(d, "kyc tiers")).map((d) => d.slug)).toEqual([
      "regulatory/aml-kyc/cdd-requirements",
    ]);

    renderWithClient(<ContextPage projectId="p-storefront" slug={null} />, client, {
      withRouter: true,
    });
    expect(await screen.findAllByTestId("context-doc-row")).toHaveLength(3);
    expect(screen.getByTestId("context-overdue").textContent).toContain("1 due for review");
    fireEvent.change(screen.getByLabelText("Search documents"), { target: { value: "pii" } });
    await waitFor(() => expect(screen.getAllByTestId("context-doc-row")).toHaveLength(1));
  });

  it("shows which documents a piece of work would be sent, and why", async () => {
    renderWithClient(<ContextPage projectId="p-storefront" slug={null} />, createMockClient(), {
      withRouter: true,
    });
    const tester = await screen.findByTestId("context-tester");
    // A document sent in every brief is there before anything is typed.
    await waitFor(() => expect(screen.getAllByTestId("context-plan-entry")).toHaveLength(1));
    expect(tester.textContent).toContain("Sent in every brief");
    fireEvent.change(screen.getByLabelText("Work to try"), {
      target: { value: "Add KYC checks to onboarding" },
    });
    await waitFor(() => expect(screen.getAllByTestId("context-plan-entry")).toHaveLength(2));
    expect(tester.textContent).toContain("Matched: kyc, onboarding");
    expect(tester.textContent).toContain("review overdue");
  });
});
