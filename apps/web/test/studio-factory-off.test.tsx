import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { FactoryOff } from "@/components/studio/factory-off";
import { createMockClient } from "@/lib/api/mock";
import { projects } from "@/lib/api/mock/fixtures/world";
import { renderWithClient } from "./utils";

it("says the factory is off and opens Automated Workflow's settings to turn it on", async () => {
  const project = projects.find((p) => p.kind === "github" && p.autonomyMode === "assisted");
  if (!project) throw new Error("no assisted project in the mock");
  renderWithClient(
    <FactoryOff projectId={project.id} note="The factory is off" />,
    createMockClient(),
    { withRouter: true },
  );
  fireEvent.click(await screen.findByRole("button", { name: "Turn on the factory" }));
  const ladder = await screen.findByTestId("autonomy-ladder");
  const workflow = within(ladder).getByRole("button", { name: /Automated Workflow/ });
  expect(workflow.getAttribute("aria-pressed")).toBe("true");
  // What is still missing is in the same place, and Studio's backlog can be picked there.
  expect(screen.getByTestId("mode-requirements").textContent).toContain("A daily budget");
  expect(screen.getByTestId("factory-intake").textContent).toContain("Take work from");
});
