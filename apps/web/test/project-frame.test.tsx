import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ProjectFrame } from "@/components/project/project-frame";
import { createMockClient } from "@/lib/api/mock";
import { ProjectPage } from "@/routes/project";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/**
 * A project as one tab bar (§13): Sessions (the landing page), GitHub issues, Jira (when linked),
 * Requirements, Factory (factory modes only), Pull requests, Automations, Context, Vision,
 * Settings.
 */

const PROJECT = "p-storefront";
const render = (tab: Parameters<typeof ProjectPage>[0]["tab"] = "sessions") =>
  renderWithClient(<ProjectPage projectId={PROJECT} tab={tab} />, createMockClient(), {
    withRouter: true,
  });

beforeEach(() => useLayoutStore.setState({ assistantOpen: false }));

describe("project tab bar", () => {
  it("lists every part of the project, with the open one marked", async () => {
    render();
    const nav = within(await screen.findByRole("navigation", { name: "Project" }));
    const links = nav.getAllByRole("link");
    expect(links.map((l) => l.textContent?.replace(/\s+/g, " ").trim())).toEqual(
      expect.arrayContaining(["GitHub issues", "Factory", "Pull requests", "Vision", "Settings"]),
    );
    for (const name of ["Automations", "Context"]) {
      expect(nav.getByRole("link", { name: new RegExp(name) })).toBeTruthy();
    }
    // Sessions comes first and is where a project opens.
    expect(links[0]?.textContent).toMatch(/^Sessions/);
    expect(links[0]?.getAttribute("aria-current")).toBe("page");
    // No Jira tab until the project is linked to Jira.
    expect(nav.queryByRole("link", { name: "Jira" })).toBeNull();
  });

  it("has no Activity tab: an old Overview link opens the Factory tab of a factory project", async () => {
    render("activity");
    const nav = within(await screen.findByRole("navigation", { name: "Project" }));
    expect(nav.queryByRole("link", { name: "Activity" })).toBeNull();
    expect(nav.getByRole("link", { name: "Factory" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByTestId("factory-panel")).toBeTruthy();
  });

  it("shows each session's spend on Sessions, with the project's totals above", async () => {
    render("sessions");
    expect(await screen.findByTestId("project-spend-strip")).toBeTruthy();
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

  it("hides the Assistant on Requirements without changing its open state on other pages", async () => {
    useLayoutStore.setState({ assistantOpen: true });
    const { unmount } = renderWithClient(
      <ProjectFrame projectId={PROJECT} section="requirements">
        <div>Requirements content</div>
      </ProjectFrame>,
      createMockClient(),
      { withRouter: true },
    );
    expect(await screen.findByText("Requirements content")).toBeTruthy();
    expect(screen.queryByTestId("project-assistant-dock")).toBeNull();
    expect(screen.queryByRole("button", { name: /Assistant/ })).toBeNull();
    expect(useLayoutStore.getState().assistantOpen).toBe(true);
    unmount();
    render("sessions");
    expect(await screen.findByTestId("project-assistant-dock")).toBeTruthy();
  });
});
