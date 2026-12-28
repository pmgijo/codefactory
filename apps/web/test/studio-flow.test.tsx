import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { StudioPage } from "@/routes/studio";
import { renderWithClient } from "./utils";

/** One pass through Product Studio on the mock: vision draft, scan, review, hand to the factory. */
describe("Product Studio", () => {
  it("goes from a paragraph to stories handed to the factory", async () => {
    const client = createMockClient();
    const projectId = "p-storefront";
    const show = (
      page?: "current" | "vision" | "sources" | "synthesize" | "review" | "backlog",
      mode?: "nodes" | "heatmap" | "map" | "list",
    ) =>
      renderWithClient(<StudioPage projectId={projectId} page={page} mode={mode} />, client, {
        withRouter: true,
      });

    // The vision is the project's vision file (the mock has one); the agent drafts a new one
    // from a paragraph into the editor, to check and save there.
    let view = show("vision");
    fireEvent.click(await screen.findByRole("button", { name: /Draft from a paragraph/ }));
    fireEvent.change(screen.getByLabelText("Product paragraph"), {
      target: {
        value:
          "We help brokers get home loans approved. Most loans should be decided the same day. Valuations should not hold loans up.",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Draft with agent/ }));
    expect(await screen.findByTestId("studio-vision-ready")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(await screen.findByRole("button", { name: /Draft from a paragraph/ })).toBeTruthy();
    view.unmount();

    // A scan proposes the backlog. One Add source menu lists every kind of source.
    view = show("sources");
    fireEvent.click(await screen.findByRole("button", { name: /Add source/ }));
    const menu = within(await screen.findByTestId("studio-add-menu"));
    for (const name of [
      "Paste text",
      "Upload a file",
      "Public link",
      "Teams",
      "Confluence",
      "SharePoint",
    ]) {
      expect(menu.getByRole("option", { name: new RegExp(name) })).toBeTruthy();
    }
    // The kinds read through a sign-in say where it stands.
    for (const kind of ["teams", "confluence", "sharepoint"]) {
      expect(await menu.findByTestId(`sign-in-${kind}`)).toBeTruthy();
    }
    // Picking one opens its form in a side panel: no dialog, and no second list of kinds.
    fireEvent.click(menu.getByRole("option", { name: /Public link/ }));
    const side = within(await screen.findByTestId("studio-source-panel"));
    expect(side.getByLabelText("Link")).toBeTruthy();
    expect(side.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    // A splitter on its left edge widens the panel.
    const splitter = screen.getByRole("separator", { name: "Resize panel" });
    fireEvent.keyDown(splitter, { key: "ArrowLeft" });
    expect(splitter.getAttribute("aria-valuenow")).toBe("424");
    fireEvent.click(side.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("studio-source-panel")).toBeNull());
    // The repository has code, so Synthesize leads to Current state first: map it once.
    view.unmount();
    view = show("synthesize");
    fireEvent.click(await screen.findByRole("button", { name: /Map current state first/ }));
    view.unmount();
    view = show("current");
    fireEvent.click(await screen.findByRole("button", { name: /Map existing code/ }));
    expect(await screen.findByText("Order a valuation")).toBeTruthy();
    // The legacy app is added beside this app's code, not as a source.
    fireEvent.click(screen.getByRole("tab", { name: /Legacy app/ }));
    expect(await screen.findByTestId("studio-legacy-add")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "This app" }));
    fireEvent.click(screen.getByRole("tab", { name: /By part of the repo/ }));
    expect(await screen.findByText(/Orders property valuations/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Orders property valuations/));
    const part = within(await screen.findByTestId("studio-unit-panel"));
    expect(part.getByText("POST")).toBeTruthy();
    expect(part.getByText("/valuations")).toBeTruthy();
    view.unmount();
    // Synthesize: the panel's debate shows, then the first run fills the empty map.
    view = show("synthesize");
    fireEvent.click(await screen.findByRole("button", { name: /Synthesize/ }));
    expect(await screen.findByTestId("studio-flow")).toBeTruthy();
    const debate = within(await screen.findByTestId("studio-debate"));
    // Each topic is a row that opens to how the panel got there.
    fireEvent.click(
      within(debate.getAllByTestId("studio-debate-topic")[0] as HTMLElement).getByRole("button"),
    );
    expect(debate.getAllByTestId("studio-critique").length).toBe(4);
    expect(debate.getByTestId("studio-agreed").textContent).toMatch(/The panel agreed/);
    // A second synthesis only proposes a change, which waits for the person's accept.
    fireEvent.click(screen.getByRole("button", { name: /Synthesize/ }));
    view.unmount();
    view = show("review");
    // The list on the left, the first change open beside it; A accepts it.
    expect(await screen.findByText("Valuer panel", { selector: "span" })).toBeTruthy();
    const detail = within(screen.getByTestId("studio-review-detail"));
    expect(detail.getByRole("heading", { name: "Valuer panel" })).toBeTruthy();
    expect(detail.getByText(/Nothing in your code does this yet/)).toBeTruthy();
    expect(detail.getByRole("button", { name: "Add to map" })).toBeTruthy();
    // E edits what it becomes; Accept as edited applies the person's version.
    fireEvent.keyDown(window, { key: "e" });
    const form = within(await screen.findByTestId("studio-change-edit"));
    fireEvent.change(form.getByLabelText("Title"), { target: { value: "Valuer panel and fees" } });
    fireEvent.click(form.getByRole("button", { name: "Accept as edited" }));
    expect((await screen.findAllByText(/All 1 decided/)).length).toBeGreaterThan(0);
    view.unmount();
    // The node view: domains around the product; a domain opens its capabilities as nodes, and
    // one opens its panel.
    view = show("backlog", "nodes");
    const nodes = within(await screen.findByTestId("studio-nodes"));
    fireEvent.click(nodes.getByRole("button", { name: /Open Valuation/ }));
    fireEvent.click(await nodes.findByRole("button", { name: /Site visit/ }));
    expect(await screen.findByTestId("studio-capability-panel")).toBeTruthy();
    view.unmount();
    // The heatmap: a tile per capability, under its domain; a tile opens its panel.
    view = show("backlog");
    const heat = within(await screen.findByTestId("studio-heatmap"));
    fireEvent.click(heat.getByRole("button", { name: /Site visit/ }));
    expect(await screen.findByTestId("studio-capability-panel")).toBeTruthy();
    view.unmount();
    view = show("backlog", "map");
    const tile = await screen.findByRole("button", { name: /Site visit/ });
    expect(tile.getAttribute("data-look")).toBe("missing");

    // A brainstorm on the capability adds an idea as a proposed story, under a new epic.
    fireEvent.click(tile);
    const panel = within(await screen.findByTestId("studio-capability-panel"));
    fireEvent.click(panel.getByRole("button", { name: /^Brainstorm$/ }));
    fireEvent.change(panel.getByLabelText("Brainstorm question"), {
      target: { value: "How could brokers book visits themselves?" },
    });
    fireEvent.click(panel.getByRole("button", { name: /Ask/ }));
    fireEvent.click(await panel.findByLabelText("Add idea Broker picks a slot"));
    fireEvent.click(panel.getByRole("button", { name: /Add 1 as stories/ }));
    fireEvent.click(await panel.findByRole("button", { name: "Back to the epics" }));
    expect(await panel.findByText("Brokers do it themselves")).toBeTruthy();

    // The specialists review an epic; an objection shows first.
    fireEvent.click(
      panel.getAllByRole("button", { name: /Ask the specialists/ })[0] as HTMLElement,
    );
    const review = await panel.findByText("Objects");
    expect(review.closest("li")?.textContent).toContain("Policy and risk");
    view.unmount();

    // A legacy app: scan a module, see its badge on the map, carry its feature over to an epic.
    await client.studio.addSource(projectId, {
      kind: "legacy",
      title: "Old loans app",
      path: "/code/old-loans",
      text: "",
    });
    view = show("current");
    fireEvent.click(await screen.findByRole("tab", { name: /Legacy app/ }));
    const legacyTab = within(await screen.findByTestId("studio-legacy-tab"));
    fireEvent.click(legacyTab.getByRole("button", { name: /Map legacy app/ }));
    expect(await legacyTab.findByText(/1 of 1 matched/)).toBeTruthy();
    // Comparing lists each capability with its parity and the differences inside.
    fireEvent.click(legacyTab.getByRole("button", { name: /Compare with this app/ }));
    fireEvent.click(within(await legacyTab.findByTestId("studio-parity-row")).getByRole("button"));
    expect(await legacyTab.findByText("Minimum notice for a site visit")).toBeTruthy();
    expect(legacyTab.getByText("50%")).toBeTruthy();
    view.unmount();
    view = show("backlog", "map");
    const site = await screen.findByRole("button", { name: /Site visit.*Legacy/ });
    fireEvent.click(site);
    const legacyPanel = within(await screen.findByTestId("studio-legacy-panel"));
    expect(legacyPanel.getByTestId("studio-legacy-coverage").textContent).toContain("2 gaps");
    fireEvent.click(legacyPanel.getByRole("button", { name: "Carry over" }));
    fireEvent.change(await legacyPanel.findByLabelText("Epic that builds Site visit check"), {
      target: { value: "e-book" },
    });
    expect(
      await legacyPanel.findByText(
        (_, el) =>
          el?.textContent ===
          "2 rules: 2 covered, 0 retired, 0 gaps · 1 contracts, 0 with the contract test merged",
      ),
    ).toBeTruthy();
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
    fireEvent.click(
      within(screen.getByTestId("studio-selection")).getByRole("button", {
        name: /Send to factory/,
      }),
    );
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
