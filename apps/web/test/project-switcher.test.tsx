import type { Project, Snapshot } from "@codefactory/contracts";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { SEARCH_FROM, SwitcherList } from "@/components/shell/top-bar/switcher-list";
import { project } from "@/lib/api/mock/fixtures/world";
import { matchProjects } from "@/lib/project-search";
import { snapshotKey } from "@/lib/queries";
import { renderWithClient } from "./utils";

/** The top bar's project switcher (§13): one row per project, search, and arrow keys. */

const named = (...names: string[]): Project[] =>
  names.map((name, i) =>
    project({ id: `p-${i}`, name, slug: name.toLowerCase(), path: `/code/${i}`, sortOrder: i }),
  );

function renderList(onClose = vi.fn()) {
  const searchRef = createRef<HTMLInputElement>();
  const result = renderWithClient(
    <SwitcherList
      current={undefined}
      query=""
      onQuery={() => {}}
      onClose={onClose}
      searchRef={searchRef}
    />,
    undefined,
    { withRouter: true },
  );
  return { ...result, onClose, searchRef };
}

const projectRow = (name: string) =>
  screen
    .getAllByRole("link")
    .find((l) => l.dataset.navRow === "project" && l.textContent?.includes(name));

describe("matching projects by name", () => {
  const list = named("Storefront", "Billing API", "notes-cli", "Search indexer");

  it("keeps the list as it is without a query", () => {
    expect(matchProjects(list, "  ").map((p) => p.name)).toEqual(list.map((p) => p.name));
  });

  it("puts the best match first and drops the rest", () => {
    expect(matchProjects(list, "bill").map((p) => p.name)).toEqual(["Billing API"]);
    expect(matchProjects(list, "search")[0]?.name).toBe("Search indexer");
    expect(matchProjects(list, "zzz")).toEqual([]);
  });
});

describe("the switcher's list", () => {
  it("shows every project collapsed, with no session rows", async () => {
    renderList();
    await screen.findByText("Storefront");
    const heads = screen.getAllByRole("link").filter((l) => l.dataset.navRow === "project");
    expect(heads.map((l) => l.getAttribute("aria-expanded"))).toEqual(["false", "false", "false"]);
    expect(document.querySelector("[data-session-id]")).toBeNull();
    // Three projects: no search box yet.
    expect(screen.queryByRole("textbox", { name: "Find a project" })).toBeNull();
  });

  it("moves with the arrow keys and expands with Right, collapses with Left", async () => {
    renderList();
    await screen.findByText("Storefront");
    const storefront = projectRow("Storefront") as HTMLElement;
    storefront.focus();

    fireEvent.keyDown(storefront, { key: "ArrowRight" });
    expect(storefront.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[data-session-id]")).not.toBeNull();

    // Right again steps into the first session; Left comes back up.
    fireEvent.keyDown(storefront, { key: "ArrowRight" });
    const session = document.activeElement as HTMLElement;
    expect(session.closest("[data-session-id]")).not.toBeNull();
    fireEvent.keyDown(session, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(storefront);

    fireEvent.keyDown(storefront, { key: "ArrowLeft" });
    expect(storefront.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(storefront, { key: "ArrowDown" });
    expect(document.activeElement).toBe(projectRow("Billing API"));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(projectRow("notes-cli"));
  });

  it("offers search from several projects on, and Enter opens the first match", async () => {
    const onClose = vi.fn();
    const searchRef = createRef<HTMLInputElement>();
    const names = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta"];
    expect(names.length).toBeGreaterThanOrEqual(SEARCH_FROM);
    const view = renderWithClient(
      <SwitcherList
        current={undefined}
        query="gam"
        onQuery={() => {}}
        onClose={onClose}
        searchRef={searchRef}
      />,
      undefined,
      { withRouter: true },
    );
    await view.findByText("Storefront");
    await act(async () => {
      view.queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? { ...s, projects: named(...names) } : s,
      );
    });
    const search = await waitFor(() => {
      const box = view.getByRole("textbox", { name: "Find a project" });
      expect(box).toBeTruthy();
      return box as HTMLInputElement;
    });
    const heads = view.getAllByRole("link").filter((l) => l.dataset.navRow === "project");
    expect(heads.map((l) => l.textContent)).toEqual([expect.stringContaining("Gamma")]);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onClose).toHaveBeenCalled();
  });
});
