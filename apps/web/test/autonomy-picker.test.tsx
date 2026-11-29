import type { Project } from "@codefactory/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AutonomyDialog } from "@/components/factory/autonomy-dialog";
import { MODE_LABEL, MODES } from "@/components/factory/meta";
import { createMockClient } from "@/lib/api/mock";
import { projects } from "@/lib/api/mock/fixtures/world";
import { renderWithClient } from "./utils";

const storefront = projects.find((p) => p.id === "p-storefront") as Project;

async function openDialog() {
  renderWithClient(
    <AutonomyDialog project={storefront} open onOpenChange={() => {}} />,
    createMockClient(),
    { withRouter: true },
  );
  const ladder = await screen.findByTestId("autonomy-ladder");
  const node = (name: string) => within(ladder).getByRole("button", { name: new RegExp(name) });
  const pressed = (name: string) => node(name).getAttribute("aria-pressed") === "true";
  return { ladder, node, pressed, progress: () => Number(ladder.getAttribute("data-progress")) };
}

describe("the autonomy mode picker", () => {
  it("names the modes Manual, Assisted, Automated Workflow and Dark factory", () => {
    expect(MODES.map((m) => m.label)).toEqual([
      "Manual",
      "Assisted",
      "Automated Workflow",
      "Dark factory",
    ]);
    expect(MODE_LABEL.software_factory).toBe("Automated Workflow");
    expect(MODE_LABEL.dark_factory).toBe("Dark factory");
    // The stored ids are unchanged, so projects and old events keep loading.
    expect(MODES.map((m) => m.id)).toEqual([
      "manual",
      "assisted",
      "software_factory",
      "dark_factory",
    ]);
  });

  it("is one row of nodes with a single description, not four panels", async () => {
    await openDialog();
    const picker = screen.getByTestId("autonomy-modes");
    const nodes = within(screen.getByTestId("autonomy-ladder")).getAllByRole("button");
    expect(nodes.map((b) => b.textContent)).toEqual([
      "Manual",
      "Assisted",
      "Automated Workflow",
      "Dark factory",
    ]);
    // Only the chosen mode's description is on screen.
    expect(within(picker).getAllByText(/Finds work:/)).toHaveLength(1);
  });

  it("shows the description of the mode you pick, and what it needs", async () => {
    const { node, pressed } = await openDialog();
    const picker = screen.getByTestId("autonomy-modes");
    fireEvent.click(node("Automated Workflow"));
    expect(pressed("Automated Workflow")).toBe(true);
    expect(within(picker).getByText(/classified as a bug, feature or docs change/)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("mode-requirements")).toBeTruthy());
    fireEvent.click(node("Dark factory"));
    expect(within(picker).getByText(/scheduled scout/)).toBeTruthy();
    expect(within(picker).queryByText(/classified as a bug, feature or docs change/)).toBeNull();
  });

  it("fills the line up to the chosen node and marks one current mode", async () => {
    const { ladder, node, progress } = await openDialog();
    fireEvent.click(node("Manual"));
    expect(progress()).toBe(0);
    fireEvent.click(node("Assisted"));
    expect(progress()).toBe(33);
    fireEvent.click(node("Dark factory"));
    expect(progress()).toBe(100);
    expect(within(ladder).getAllByText("Current")).toHaveLength(1);
  });

  it("moves along the line with the arrow keys and stops at the ends", async () => {
    const { ladder, node, pressed } = await openDialog();
    const group = within(ladder).getByRole("group", { name: "Autonomy mode" });
    fireEvent.click(node("Manual"));
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(pressed("Assisted")).toBe(true);
    fireEvent.keyDown(group, { key: "End" });
    expect(pressed("Dark factory")).toBe(true);
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(pressed("Dark factory")).toBe(true);
    fireEvent.keyDown(group, { key: "Home" });
    expect(pressed("Manual")).toBe(true);
  });
});
