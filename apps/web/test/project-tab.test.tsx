import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionStrip } from "@/components/shell/top-bar/session-strip";
import { createMockClient } from "@/lib/api/mock";
import { useOpenSessionsStore } from "@/stores/open-sessions";
import { useProjectTabStore } from "@/stores/project-tab";
import { renderWithClient } from "./utils";

describe("The project tab on the strip", () => {
  it("follows Home and takes you back to the page you were on in the last project", async () => {
    useOpenSessionsStore.setState({ ids: [] });
    useProjectTabStore.setState({
      last: "p-storefront",
      places: { "p-storefront": "/projects/p-storefront?tab=factory" },
    });
    renderWithClient(<SessionStrip />, createMockClient(), { withRouter: true });
    const tab = await screen.findByTestId("project-tab");
    const strip = screen.getByRole("navigation", { name: "Open sessions" });
    expect(strip.children[1]).toBe(tab);
    expect(within(tab).getByRole("link").getAttribute("href")).toBe(
      "/projects/p-storefront?tab=factory",
    );
  });

  it("is not there before you open a project", async () => {
    useProjectTabStore.setState({ last: null, places: {} });
    renderWithClient(<SessionStrip />, createMockClient(), { withRouter: true });
    await screen.findByTestId("home-tab");
    expect(screen.queryByTestId("project-tab")).toBeNull();
  });
});
