import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { notSetUp } from "@/components/project/not-set-up";
import { ProjectFrame } from "@/components/project/project-frame";
import { sectionAt } from "@/components/project/sections";
import { ProjectNav } from "@/components/shell/sidebar/project-nav";
import { createMockClient } from "@/lib/api/mock";
import { useProject } from "@/lib/queries";
import { ProjectPage } from "@/routes/project";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/** A project's pages (§13): its entries in the app's sidebar, and the tabs of Work and Setup. */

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
  it("keeps engineering to Work and Setup in the sidebar, each with its pages as tabs", async () => {
    render();
    const work = within(await screen.findByRole("navigation", { name: "Work" }));
    const names = work
      .getAllByRole("link")
      .map((l) => l.textContent?.replace(/\s*\d.*$/, "").trim());
    // Every project has the same tabs, whatever is connected.
    expect(names).toEqual([
      "GitHub issues",
      "Jira",
      "Sessions",
      "Factory",
      "Pull requests",
      "Security",
      "Automations",
    ]);
    expect(work.getByRole("link", { name: /Sessions/ }).getAttribute("aria-current")).toBe("page");
    // A factory project shows how far its work is, over the tabs.
    expect(await screen.findByTestId("work-flow")).toBeTruthy();
    // On wider screens the sidebar has the project's entries: the page doesn't repeat them.
    expect(screen.queryByTestId("project-tabs")).toBeNull();
    renderWithClient(<SidebarNav projectId={PROJECT} />, createMockClient(), { withRouter: true });
    const nav = within(await screen.findByTestId("sidebar-project-nav"));
    const links = nav
      .getAllByRole("link")
      .map((l) => l.textContent?.replace(/\s*\d.*$/, "").trim());
    expect(links[0]).toBe("Overview");
    expect(links.slice(links.indexOf("Studio settings") + 1).map((l) => l?.split(" ")[0])).toEqual([
      "Work",
      "Setup",
    ]);
  });

  it("says how to set up a tab with nothing connected behind it", async () => {
    render("jira");
    expect((await screen.findByTestId("not-set-up")).textContent).toContain("No Jira space linked");
    const project = { kind: "local", jira: null, security: null, sonar: null } as never;
    expect(notSetUp(project, false, "factory")).toBe("factory");
    expect(notSetUp(project, false, "sessions")).toBeNull();
  });

  it("finds the page an address shows, old ones included", () => {
    const at = (path: string, search = {}, factory = false) =>
      sectionAt(path, "/projects/p", search, factory);
    expect(at("/projects/p")).toBe("overview");
    expect(at("/projects/p", { archived: true })).toBe("sessions");
    expect(at("/projects/p", { tab: "activity" }, true)).toBe("factory");
    expect(at("/projects/p/factory/item-1")).toBe("factory");
    expect(at("/projects/p/automations/a")).toBe("automations");
    expect(at("/projects/p/new")).toBeNull();
    expect(at("/projects/p2")).toBeNull();
  });

  it("has no Activity tab: an old Overview link opens the Factory tab of a factory project", async () => {
    render("activity");
    expect(await screen.findByTestId("factory-panel")).toBeTruthy();
    const tabs = within(screen.getByTestId("group-tabs"));
    expect(tabs.queryByRole("link", { name: "Activity" })).toBeNull();
    expect(tabs.getByRole("link", { name: "Factory" }).getAttribute("aria-current")).toBe("page");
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
