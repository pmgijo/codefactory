import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { ProjectPage } from "@/routes/project";
import { renderWithClient } from "./utils";

describe("the GitHub issues and Jira tabs", () => {
  it("lists the project's GitHub issues with Start, and no Jira tasks", async () => {
    renderWithClient(<ProjectPage projectId="p-storefront" tab="issues" />, createMockClient(), {
      withRouter: true,
    });
    expect(await screen.findByTestId("work-page")).toBeTruthy();
    const issues = await screen.findByRole("region", { name: "GitHub issues" });
    const rows = await within(issues).findAllByTestId("work-row");
    expect(rows.length).toBeGreaterThan(0);
    expect(screen.getByRole("group", { name: "Show" })).toBeTruthy();
    expect(screen.queryByTestId("work-row-toggle")).toBeNull();
  });

  it("gives a linked project a Jira tab whose tasks open to a rendered description", async () => {
    const client = createMockClient();
    await client.updateProject("p-storefront", {
      jira: { site: "acme.atlassian.net", projectKey: "PAY", jql: null },
    });
    await client.jira.connect();
    renderWithClient(<ProjectPage projectId="p-storefront" tab="jira" />, client, {
      withRouter: true,
    });
    const nav = within(await screen.findByRole("navigation", { name: "Project" }));
    expect((await nav.findByRole("link", { name: "Jira" })).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.queryByRole("region", { name: "GitHub issues" })).toBeNull();

    // PAY-127's description arrives as HTML: it renders as a heading, not as tags.
    const toggle = (await screen.findAllByTestId("work-row-toggle")).find((b) =>
      b.textContent?.includes("PAY-127"),
    );
    toggle?.click();
    const description = await screen.findByTestId("jira-task-description");
    expect(await within(description).findByRole("heading", { name: "Why" })).toBeTruthy();
    expect(description.textContent).not.toContain("<h2>");
  });
});
