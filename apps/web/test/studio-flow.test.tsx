import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { StudioPage } from "@/routes/studio";
import { renderWithClient } from "./utils";

/** One pass through Product Studio on the mock: vision draft, scan, review, hand to the factory. */
describe("Product Studio", () => {
  it("brainstorms the vision, drafts it, and swaps a general goal for a clearer one", async () => {
    const client = createMockClient();
    const show = () =>
      renderWithClient(<StudioPage projectId="p-storefront" page="vision" />, client, {
        withRouter: true,
      });
    const view = show();
    fireEvent.click(await screen.findByRole("button", { name: "Brainstorm" }));
    // What the project is shapes the questions, so it is asked first.
    fireEvent.click(await screen.findByRole("button", { name: /Improve this app/ }));
    const say = (text: string) => {
      fireEvent.change(screen.getByLabelText("Your message"), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    };
    await screen.findByText("What do you want to achieve?");
    say("Customers get an answer the same day.");
    expect(await screen.findByText("What happens when a request is turned down?")).toBeTruthy();
    expect(screen.getByText(/2 suggestions aren't answered yet/)).toBeTruthy();
    const idea = within(
      screen.getByRole("group", { name: "Answer: A customer can cancel a request they made" }),
    );
    fireEvent.click(idea.getByRole("button", { name: "Yes" }));
    await waitFor(() =>
      expect(idea.getByRole("button", { name: "Yes" }).getAttribute("aria-pressed")).toBe("true"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Draft the vision" }));
    expect(await screen.findByTestId("vision-live-preview")).toBeTruthy();
    // Coming back later opens the waiting draft, not the file that loads after it.
    view.unmount();
    show();
    await waitFor(() =>
      expect(
        within(screen.getByTestId("vision-live-preview")).getByText(
          "A customer can cancel a request they made",
        ),
      ).toBeTruthy(),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Discard draft" }));
    // The conversation is kept, and the file is back with its goal check.
    fireEvent.click(await screen.findByRole("button", { name: "Continue the brainstorm" }));
    expect(await screen.findByText("Customers get an answer the same day.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to the vision" }));
    const check = within(await screen.findByTestId("studio-goal-check"));
    fireEvent.click(check.getByRole("button", { name: "Check the goals" }));
    fireEvent.click(
      (await check.findAllByRole("button", { name: /Use this instead/ }))[0] as Element,
    );
    expect(
      (await within(await screen.findByTestId("vision-live-preview")).findAllByText(/how long/))
        .length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
  });

  it("goes from a paragraph to stories handed to the factory", async () => {
    const client = createMockClient();
    const projectId = "p-storefront";
    const show = (
      page?: "current" | "vision" | "sources" | "synthesize" | "review" | "backlog",
      mode?: "heatmap" | "list",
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
    fireEvent.click(await screen.findByRole("button", { name: /Read the code first/ }));
    view.unmount();
    view = show("current");
    // First, what the project is; it decides what this step asks for.
    fireEvent.click(await screen.findByRole("button", { name: /Improve this app/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Read the code/ }));
    expect(await screen.findByText("Order a valuation")).toBeTruthy();
    // Modernising puts the old app first, beside this app's code.
    fireEvent.pointerDown(screen.getByRole("button", { name: /Project type/ }), { button: 0 });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Modernising an old app/ }));
    expect(await screen.findByTestId("studio-legacy-add")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "New app" }));
    fireEvent.click(await screen.findByRole("tab", { name: /By part of the repo/ }));
    expect(await screen.findByText(/Orders property valuations/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Orders property valuations/));
    const part = within(await screen.findByTestId("studio-unit-panel"));
    expect(part.getByText("POST")).toBeTruthy();
    expect(part.getByText("/valuations")).toBeTruthy();
    view.unmount();
    // Synthesize: the panel's debate shows, then the first run fills the empty map.
    view = show("synthesize");
    fireEvent.click(await screen.findByRole("button", { name: /Find the gaps/ }));
    expect(await screen.findByTestId("studio-flow")).toBeTruthy();
    const debate = within(await screen.findByTestId("studio-debate"));
    // Each topic is a row that opens to how the panel got there.
    fireEvent.click(
      within(debate.getAllByTestId("studio-debate-topic")[0] as HTMLElement).getByRole("button"),
    );
    expect(debate.getAllByTestId("studio-critique").length).toBe(4);
    expect(debate.getByTestId("studio-agreed").textContent).toMatch(/The panel agreed/);
    // A second synthesis only proposes a change, which waits for the person's accept.
    fireEvent.click(screen.getByRole("button", { name: /Find the gaps/ }));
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
    // The heatmap: a tile per capability, under its domain; a tile opens its panel.
    view = show("backlog");
    const heat = within(await screen.findByTestId("studio-heatmap"));
    fireEvent.click(heat.getByRole("button", { name: /Site visit/ }));
    expect(await screen.findByTestId("studio-capability-panel")).toBeTruthy();
    view.unmount();
    view = show("backlog");
    const tile = await screen.findByRole("button", { name: /Site visit/ });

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

    // An old app known by its code: read a module, see its badge on the heatmap, carry its feature over to an epic.
    await client.studio.addSource(projectId, {
      kind: "legacy",
      title: "Old loans app",
      path: "/code/old-loans",
      text: "",
    });
    view = show("current");
    const legacyTab = within(await screen.findByTestId("studio-legacy-tab"));
    fireEvent.click(legacyTab.getByRole("button", { name: /Read the old app/ }));
    // Read, the old app shows as a map of its modules and features.
    expect(await legacyTab.findByText(/1 feature · 2 business rules/)).toBeTruthy();
    expect(await legacyTab.findByRole("button", { name: "Site visit check" })).toBeTruthy();
    // Parity: compare, then open a capability's trace from the old app to the new one.
    fireEvent.click(screen.getByRole("tab", { name: "Parity" }));
    const parity = within(await screen.findByTestId("studio-parity-tab"));
    fireEvent.click(parity.getByRole("button", { name: /Compare with the new app/ }));
    fireEvent.click(await parity.findByRole("button", { name: "Site visit" }));
    const trace = within(await screen.findByTestId("studio-trace"));
    expect(await trace.findByText("Minimum notice for a site visit")).toBeTruthy();
    expect(trace.getByText(/links confirmed/)).toBeTruthy();
    // An old feature can be marked not applicable, and taken back.
    fireEvent.click(trace.getByRole("button", { name: /Not applicable/ }));
    fireEvent.click(trace.getByRole("button", { name: "Mark not applicable" }));
    fireEvent.click(await trace.findByRole("button", { name: /Undo/ }));
    expect(await trace.findByRole("button", { name: /Not applicable/ })).toBeTruthy();
    fireEvent.click(trace.getByRole("tab", { name: "Builder hand-off" }));
    expect(trace.getByText(/Verify: \[BR-VALUATION-001\]/)).toBeTruthy();
    view.unmount();
    view = show("backlog");
    const site = await screen.findByRole("button", { name: /Site visit.*Old app/ });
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
    fireEvent.click(await screen.findByRole("button", { name: "Send 1 story" }));
    fireEvent.click(await screen.findByRole("button", { name: /^In factory/ }));
    expect(
      await within(screen.getByTestId("studio-list")).findByText(
        "Flag loans that need a site visit",
      ),
    ).toBeTruthy();
    view.unmount();
  });
});
