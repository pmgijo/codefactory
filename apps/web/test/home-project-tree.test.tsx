import type { Session, Snapshot } from "@codefactory/contracts";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HomeProjects } from "@/components/home/home-projects";
import { createMockClient } from "@/lib/api/mock";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { projectActivity, projectWorkers, TREE_MAX_PROJECTS } from "@/lib/project-tree";
import { snapshotKey } from "@/lib/queries";
import { renderWithClient } from "./utils";

/** Home's project cards (§13): up to two projects show their Assistant and workers as a tree. */

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 10, 29, 12, 0) - minutesAgo * 60_000);
const agent = (
  id: string,
  projectId: string,
  status: Session["status"],
  minutesAgo = 0,
  extra: Partial<Session> = {},
): Session =>
  makeSession({
    id,
    projectId,
    role: "agent",
    status,
    provider: "claude",
    workKey: `task:${id}`,
    purpose: `Task ${id}`,
    updatedAt: at(minutesAgo).toISOString(),
    ...extra,
  });

describe("a project's workers and what it is doing", () => {
  it("orders workers: needs you, then running, then failed, then the rest", () => {
    const list = [
      agent("done", "p", "completed", 1),
      agent("run-old", "p", "running", 30),
      agent("fail", "p", "failed", 2),
      agent("wait", "p", "waiting", 60),
      agent("run-new", "p", "running", 3),
      agent("other-project", "q", "running", 0),
      agent("gone", "p", "running", 0, { archivedAt: at(1).toISOString() }),
      agent("pm", "p", "running", 0, { role: "pm" }),
    ];
    expect(projectWorkers(list, "p").map((s) => s.id)).toEqual([
      "wait",
      "run-new",
      "run-old",
      "fail",
      "done",
    ]);
  });

  it("says waiting before running before idle", () => {
    const w = (...s: Session["status"][]) => s.map((x, i) => agent(`s${i}`, "p", x));
    expect(projectActivity(w("running", "waiting"))).toMatchObject({ state: "waiting" });
    expect(projectActivity(w("running", "starting", "idle"))).toMatchObject({
      state: "running",
      running: 2,
    });
    expect(projectActivity(w("idle", "completed"))).toMatchObject({ state: "idle" });
    expect(projectActivity([])).toMatchObject({ state: "idle", running: 0, waiting: 0 });
  });
});

/**
 * Render Home's projects with only the first `count` projects of the mock world and, for the
 * first of them, exactly the sessions `workers` makes (none of the mock's own).
 */
async function renderWith(count: number, workers: (projectId: string) => Session[] = () => []) {
  cleanup();
  const { queryClient } = renderWithClient(<HomeProjects />, createMockClient(), {
    withRouter: true,
  });
  await screen.findAllByTestId("home-project-card");
  act(() => {
    queryClient.setQueryData<Snapshot>(snapshotKey, (snap) => {
      if (!snap) return snap;
      const projects = snap.projects.slice(0, count);
      const first = projects[0]?.id ?? "";
      return {
        ...snap,
        projects,
        sessions: snap.sessions.filter((s) => s.projectId !== first).concat(workers(first)),
      };
    });
  });
  await waitFor(() => expect(screen.getAllByTestId("home-project-card")).toHaveLength(count));
  return screen.getAllByTestId("home-project-card");
}

describe("Home's project cards", () => {
  it("show a tree with the Assistant and the workers for up to two projects", async () => {
    const cards = await renderWith(TREE_MAX_PROJECTS, (p) => [agent("a", p, "running")]);
    expect(cards).toHaveLength(TREE_MAX_PROJECTS);
    for (const card of cards) {
      const tree = within(card).getByTestId("home-project-tree");
      expect(within(tree).getByTestId("home-tree-assistant")).toBeTruthy();
    }
    const first = within(cards[0] as HTMLElement);
    expect(first.getAllByTestId("home-tree-worker")).toHaveLength(1);
    expect(first.getByTestId("home-tree-worker").getAttribute("href")).toBe("/sessions/a");
  });

  it("go back to plain cards from three projects on", async () => {
    const cards = await renderWith(TREE_MAX_PROJECTS + 1);
    expect(cards).toHaveLength(TREE_MAX_PROJECTS + 1);
    expect(screen.queryByTestId("home-project-tree")).toBeNull();
  });

  it("badge a project that is running, and one that needs you, and leave an idle one plain", async () => {
    let cards = await renderWith(1, (p) => [agent("r", p, "running")]);
    expect((cards[0] as HTMLElement).dataset.activity).toBe("running");
    expect(within(cards[0] as HTMLElement).getByTestId("home-project-activity").textContent).toBe(
      "Running",
    );

    cards = await renderWith(1, (p) => [agent("r", p, "running"), agent("w", p, "waiting")]);
    const badge = within(cards[0] as HTMLElement).getByTestId("home-project-activity");
    expect(badge.dataset.state).toBe("waiting");
    expect(badge.textContent).toBe("Needs you");

    cards = await renderWith(1, (p) => [agent("i", p, "idle")]);
    expect((cards[0] as HTMLElement).dataset.activity).toBe("idle");
    expect(screen.queryAllByTestId("home-project-activity")).toHaveLength(0);
  });

  it("show three workers and count the rest", async () => {
    await renderWith(1, (p) => Array.from({ length: 9 }, (_, i) => agent(`m${i}`, p, "idle", i)));
    expect(await screen.findAllByTestId("home-tree-worker")).toHaveLength(3);
    expect(screen.getByText("6 more workers")).toBeTruthy();
  });
});
