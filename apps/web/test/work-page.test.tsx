import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { ProjectPage } from "@/routes/project";
import { renderWithClient } from "./utils";

describe("the Work tab", () => {
  it("is the project's landing page, listing its GitHub issues with Start", async () => {
    renderWithClient(<ProjectPage projectId="p-storefront" tab="work" />, createMockClient(), {
      withRouter: true,
    });
    expect(await screen.findByTestId("work-page")).toBeTruthy();
    const issues = await screen.findByRole("region", { name: "GitHub issues" });
    const rows = await within(issues).findAllByTestId("work-row");
    expect(rows.length).toBeGreaterThan(0);
    expect(screen.getByRole("group", { name: "Show" })).toBeTruthy();
  });
});
