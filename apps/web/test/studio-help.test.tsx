import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { StudioHelp } from "@/components/studio/studio-help";

it("opens on the step of the page you are on, with the flow and the terms", async () => {
  render(<StudioHelp page="parity" />);
  await userEvent.click(screen.getByTestId("studio-help"));
  expect(screen.getByRole("button", { name: /Gap analysis/, current: "step" })).toBeTruthy();
  expect(screen.getByTestId("studio-help-parity").textContent).toContain("What's yours");
  expect(screen.getByTestId("studio-help-build").textContent).not.toContain("What's yours");
  expect(screen.getByTestId("studio-help-terms").textContent).toContain("Reconcile");
});
