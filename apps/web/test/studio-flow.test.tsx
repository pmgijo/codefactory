import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { StudioPage } from "@/routes/studio";
import { renderWithClient } from "./utils";

/** One pass through Product Studio on the mock: vision, scan, review, hand to the factory. */
describe("Product Studio", () => {
  it("goes from a paragraph to stories handed to the factory", async () => {
    const client = createMockClient();
    const projectId = "p-storefront";
    const show = (page?: "vision" | "sources" | "backlog", mode?: "map" | "list") =>
      renderWithClient(<StudioPage projectId={projectId} page={page} mode={mode} />, client, {
        withRouter: true,
      });

    // A new studio opens on the vision.
    let view = show();
    fireEvent.change(await screen.findByLabelText("Product paragraph"), {
      target: {
        value:
          "We help brokers get home loans approved. Most loans should be decided the same day. Valuations should not hold loans up.",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Draft with agent/ }));
    const statement = (await screen.findByLabelText("Vision statement")) as HTMLTextAreaElement;
    expect(statement.value).toBe("We help brokers get home loans approved.");
    expect((screen.getByLabelText("Goal 1") as HTMLInputElement).value).toBe(
      "Most loans should be decided the same day",
    );
    fireEvent.click(screen.getByRole("button", { name: "Approve vision" }));
    expect((await screen.findByTestId("studio-vision-approved")).textContent).toContain("v1");
    view.unmount();

    // A scan proposes the backlog.
    view = show("sources");
    fireEvent.click(await screen.findByRole("button", { name: /Run scan/ }));
    view.unmount();
    view = show("backlog", "map");
    const tile = await screen.findByRole("button", { name: /Site visit/ });
    expect(tile.getAttribute("data-look")).toBe("missing");
    view.unmount();

    // Review in the list: accept a story, then hand it over.
    view = show("backlog", "list");
    const list = await screen.findByTestId("studio-list");
    fireEvent.click(within(list).getByLabelText("Select Flag loans that need a site visit"));
    fireEvent.click(
      within(screen.getByTestId("studio-selection")).getByRole("button", { name: /Accept/ }),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Accepted/ }));
    fireEvent.click(await screen.findByLabelText("Select Flag loans that need a site visit"));
    fireEvent.click(screen.getByRole("button", { name: /Hand to Factory/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Raise 1 issue" }));
    fireEvent.click(await screen.findByRole("button", { name: /^In factory/ }));
    expect(
      await within(screen.getByTestId("studio-list")).findByText(
        "Flag loans that need a site visit",
      ),
    ).toBeTruthy();
    view.unmount();
  });
});
