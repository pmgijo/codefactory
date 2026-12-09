import { Project } from "@codefactory/contracts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AutomationIntakeSettings } from "@/components/project/automation-intake-settings";
import { createMockClient } from "@/lib/api/mock";
import { renderWithClient } from "./utils";

const project = Project.parse({
  id: "p1",
  kind: "local",
  name: "Local",
  slug: "local",
  path: "C:\\repo",
  defaultBranch: null,
  defaultProvider: null,
  autonomy: null,
  timezone: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  archivedAt: null,
});

describe("project automation issue intake settings", () => {
  it("shows backward-compatible defaults and saves the chosen sources and labels", async () => {
    const client = createMockClient();
    const update = vi.spyOn(client, "updateProject").mockResolvedValue(project);
    renderWithClient(<AutomationIntakeSettings project={project} />, client);
    expect(screen.getByRole("button", { name: "Both" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("GitHub intake label") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Jira intake label") as HTMLInputElement).value).toBe(
      "codefactory",
    );
    fireEvent.click(screen.getByRole("button", { name: "Jira" }));
    fireEvent.change(screen.getByLabelText("Jira intake label"), {
      target: { value: "agent-ready" },
    });
    fireEvent.change(screen.getByLabelText("GitHub intake label"), { target: { value: "ready" } });
    fireEvent.click(screen.getByRole("button", { name: "Save issue intake" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith("p1", {
        automationIntake: { source: "jira", githubLabel: "ready", jiraLabel: "agent-ready" },
      }),
    );
  });
});
