import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ProjectFrame } from "@/components/project/project-frame";
import { ProjectNav } from "@/components/shell/sidebar/project-nav";
import { createMockClient } from "@/lib/api/mock";
import { useProject } from "@/lib/queries";
import { ProjectPage } from "@/routes/project";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/**
 * A project's pages (§13), listed in the app's sidebar on wider screens: Sessions (the landing
 * page), GitHub issues, Jira (when linked), Requirements, Factory (factory modes only), Pull
 * requests, Automations, Context, Vision, Assistant, Settings.
 */

function SidebarNav({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  return project ? <ProjectNav project={project} /> : null;
}

const PROJECT = "p-storefront";
const render = (tab: Parameters<typeof ProjectPage>[0]["tab"] = "sessions") =>
  renderWithClient(<ProjectPage projectId={PROJECT} tab={tab} />, createMockClient(), {
    withRouter: true,
  });

beforeEach(() => useLayoutStore.setState({ assistantOpen: false }));

describe("project tab bar", () => {
  it("lists every part of the project in the sidebar, not in a tab bar over the page", async () => {
    render();
    expect(await screen.findByTestId("project-spend-strip")).toBeTruthy();
    // On wider screens the sidebar lists the pages: the page has no tab bar of its own.
    expect(screen.queryByTestId("project-tabs")).toBeNull();
    renderWithClient(<SidebarNav projectId={PROJECT} />, createMockClient(), { withRouter: true });
    const nav = within(await screen.findByTestId("sidebar-project-nav"));
    const links = nav.getAllByRole("link").map((l) => l.textContent?.replace(/\s+/g, " ").trim());
    expect(links).toEqual(
      expect.arrayContaining(["GitHub issues", "Factory", "Pull requests", "Settings"]),
    );
    for (const name of ["Sessions", "Automations", "Context", "Assistant"]) {
      expect(nav.getByRole("link", { name: new RegExp(name) })).toBeTruthy();
    }
    // Sessions leads the engineering pages, right after Product Studio's (on in the mock).
    expect(links.findIndex((l) => l?.startsWith("Sessions"))).toBe(
      links.indexOf("Studio settings") + 1,
    );
    // With Studio on (as in the mock), its vision and Sources take Vision's and Requirements' place.
    expect(links).not.toContain("Vision");
    expect(links).not.toContain("Requirements");
    // No Jira page until the project is linked to Jira.
    expect(nav.queryByRole("link", { name: "Jira" })).toBeNull();
  });

  it("has no Activity tab: an old Overview link opens the Factory tab of a factory project", async () => {
    render("activity");
    expect(await screen.findByTestId("factory-panel")).toBeTruthy();
    renderWithClient(<SidebarNav projectId={PROJECT} />, createMockClient(), { withRouter: true });
    const nav = within(await screen.findByTestId("sidebar-project-nav"));
    expect(nav.queryByRole("link", { name: "Activity" })).toBeNull();
    expect(nav.getByRole("link", { name: "Factory" })).toBeTruthy();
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
