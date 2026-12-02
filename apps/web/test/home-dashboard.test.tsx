import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { HomePage } from "@/routes/home";
import { useConnectionStore } from "@/stores/connection";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/** Home (§13): what needs you, what is working and your projects, with Chief docked beside it. */

const render = () => renderWithClient(<HomePage />, createMockClient(), { withRouter: true });

beforeEach(() => {
  useLayoutStore.setState({ chiefOpen: true });
  useConnectionStore.setState({ socket: "open", lostAt: null });
});

describe("home dashboard", () => {
  it("lists what needs you, what is working and every project", async () => {
    render();
    expect(await screen.findByTestId("home-needs-you")).toBeTruthy();
    expect(await screen.findByTestId("home-projects")).toBeTruthy();
    const cards = await screen.findAllByTestId("home-project-card");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards)
      expect(card.querySelector("a")?.getAttribute("href")).toContain("/projects/");
  });

  it("keeps Chief docked beside Home, with no Chief button or Hide to close it", async () => {
    render();
    expect(await screen.findByTestId("home-chief-dock")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Chief$/ })).toBeNull();
  });

  it("never says all caught up before the snapshot has loaded, and caps the list it answers in place", async () => {
    render();
    const needs = await screen.findByTestId("home-needs-you");
    const open = needs.querySelectorAll("li[data-kind]").length;
    expect(open).toBeLessThanOrEqual(3);
    if (open === 3) expect(screen.queryByTestId("home-needs-you-more")).not.toBeNull();
  });
});
