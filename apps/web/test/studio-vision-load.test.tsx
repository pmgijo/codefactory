import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { StudioPage } from "@/routes/studio";
import { renderWithClient } from "./utils";

/** The vision page is never blank: a vision file that can't be loaded says so, with Retry. */
describe("Target vision while its file can't be loaded", () => {
  it("says why and offers Retry, then shows the goals once it loads", async () => {
    const client = createMockClient();
    const projectId = "p-storefront";
    await client.factory.saveVision(
      projectId,
      "# Vision\n\n## Goals\n\n1. Brokers see a top-up decision within 2 minutes\n",
    );
    // The mock's Studio view reads the vision file too: keep the view as it was before it failed.
    const studioView = await client.studio.view(projectId);
    client.studio.view = async () => studioView;
    const load = client.factory.vision.bind(client.factory);
    let fail = true;
    client.factory.vision = (id: string) =>
      fail ? Promise.reject(new Error("The server is busy")) : load(id);
    renderWithClient(<StudioPage projectId={projectId} page="vision" />, client, {
      withRouter: true,
    });
    expect(
      await screen.findByText(/The vision file couldn't be loaded/, undefined, { timeout: 5000 }),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("studio-vision-doc-toggle")).toBeTruthy();
  });
});
