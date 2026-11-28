import type { Session } from "@codefactory/contracts";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ProjectSessions } from "@/components/shell/sidebar/project-sessions";
import { makeSession } from "@/lib/api/mock/fixtures/helpers";
import { useLayoutStore } from "@/stores/layout";
import { renderWithClient } from "./utils";

/** A project's sessions listed directly under it in the sidebar (§13). */

const sessions = (n: number): Session[] =>
  Array.from({ length: n }, (_, i) =>
    makeSession({
      id: `s-${i}`,
      projectId: "p-storefront",
      role: "agent",
      status: "idle",
      provider: "claude",
      workKey: `task:${i}`,
      purpose: `Task number ${i}`,
    }),
  );

beforeEach(() => useLayoutStore.setState({ expandedProjects: {} }));

describe("project sessions in the sidebar", () => {
  it("lists the sessions as rows, without an Assistant or automations row between", () => {
    renderWithClient(<ProjectSessions sessions={sessions(3)} />, undefined, { withRouter: true });
    return screen.findAllByRole("link").then((links) => {
      expect(links.map((l) => l.textContent)).toEqual([
        expect.stringContaining("Task number 0"),
        expect.stringContaining("Task number 1"),
        expect.stringContaining("Task number 2"),
      ]);
      expect(screen.queryByRole("link", { name: /Assistant|Automations/ })).toBeNull();
    });
  });

  it("shows six, then the rest on request", async () => {
    renderWithClient(<ProjectSessions sessions={sessions(9)} />, undefined, { withRouter: true });
    expect(await screen.findAllByRole("link")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
    expect(screen.getAllByRole("link")).toHaveLength(9);
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getAllByRole("link")).toHaveLength(6);
  });

  it("says there are no sessions instead of an empty gap", async () => {
    renderWithClient(<ProjectSessions sessions={[]} />, undefined, { withRouter: true });
    expect((await screen.findByTestId("sidebar-no-sessions")).textContent).toBe("No sessions yet");
  });
});
