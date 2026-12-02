import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { createMockClient } from "@/lib/api/mock";
import { ProjectPage } from "@/routes/project";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/** A project as one tab bar (§13): Work, Sessions, Pull requests, Automations, Context, Vision, Activity, Settings. */

const PROJECT = "p-storefront";
const render = (tab: Parameters<typeof ProjectPage>[0]["tab"] = "work") =>
  renderWithClient(<ProjectPage projectId={PROJECT} tab={tab} />, createMockClient(), {
    withRouter: true,
  });

beforeEach(() => useLayoutStore.setState({ assistantOpen: false }));

describe("project tab bar", () => {
  it("lists every part of the project, with the open one marked", async () => {
    render();
    const nav = within(await screen.findByRole("navigation", { name: "Project" }));
    expect(nav.getAllByRole("link").map((l) => l.textContent?.replace(/\s+/g, " ").trim())).toEqual(
      expect.arrayContaining(["Work", "Pull requests", "Vision", "Activity", "Settings"]),
    );
    for (const name of ["Sessions", "Automations", "Context"]) {
      expect(nav.getByRole("link", { name: new RegExp(name) })).toBeTruthy();
    }
    expect(nav.getByRole("link", { name: "Work" }).getAttribute("aria-current")).toBe("page");
  });

  it("leads Activity (what Overview was) with four numbers and a Context card", async () => {
    render("activity");
    const stats = await screen.findByTestId("overview-stats");
    expect(stats.textContent).toMatch(/Working/);
    expect(stats.textContent).toMatch(/Need you/);
    expect(stats.textContent).toMatch(/Open pull requests/);
    expect(stats.textContent).toMatch(/Spent this month/);
    expect(await screen.findByTestId("project-context-card")).toBeTruthy();
  });

  it("has one main button, New session, and the mode is set in Settings, not in a tab of its own", async () => {
    render("settings");
    expect(await screen.findByTestId("autonomy-panel")).toBeTruthy();
    expect(screen.getByRole("link", { name: /New session/ }).getAttribute("href")).toContain(
      "/new",
    );
    expect(screen.queryByRole("link", { name: "Mode" })).toBeNull();
    expect(screen.getByTestId("autonomy-mode-button").getAttribute("href")).toContain(
      "tab=settings",
    );
  });
});

describe("Assistant beside the project", () => {
  it("docks beside the page when asked, and folds away again", async () => {
    render();
    const button = await screen.findByRole("button", { name: /Assistant/ });
    expect(screen.queryByTestId("project-assistant-dock")).toBeNull();
    fireEvent.click(button);
    expect(await screen.findByTestId("project-assistant-dock")).toBeTruthy();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(await screen.findByRole("button", { name: "Hide" }));
    await waitFor(() => expect(screen.queryByTestId("project-assistant-dock")).toBeNull());
  });

  it("stays open as the person moves between the project's pages", async () => {
    useLayoutStore.setState({ assistantOpen: true });
    const { unmount } = render("github");
    expect(await screen.findByTestId("project-assistant-dock")).toBeTruthy();
    unmount();
    render("sessions");
    expect(await screen.findByTestId("project-assistant-dock")).toBeTruthy();
  });
});
