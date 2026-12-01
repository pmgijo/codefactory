import type { JiraTask, Project } from "@codefactory/contracts";
import { describe, expect, it } from "vitest";
import { upNext } from "@/components/home/up-next-jira";

/** Home's "Up next in Jira": your open tasks across linked projects, newest changes first. */

const task = (key: string, over: Partial<JiraTask> = {}): JiraTask => ({
  projectId: "p",
  key,
  summary: key,
  status: "To Do",
  statusCategory: "todo",
  type: null,
  priority: null,
  assignee: "Ada",
  assigneeId: "me",
  reporter: null,
  labels: [],
  description: null,
  url: `https://a.atlassian.net/browse/${key}`,
  updatedAt: "2026-12-01T09:00:00.000Z",
  ...over,
});
const project = (id: string) => ({ id, name: id }) as Project;

describe("up next in Jira", () => {
  it("lists only your open tasks, newest changes first, across projects", () => {
    const rows = upNext(
      [
        {
          project: project("billing"),
          tasks: [
            task("PAY-1"),
            task("PAY-2", { assigneeId: "someone" }),
            task("PAY-3", { statusCategory: "done" }),
          ],
        },
        {
          project: project("web"),
          tasks: [task("WEB-9", { updatedAt: "2026-12-01T10:00:00.000Z" })],
        },
      ],
      "me",
    );
    expect(rows.map((r) => [r.project.id, r.task.key])).toEqual([
      ["web", "WEB-9"],
      ["billing", "PAY-1"],
    ]);
  });

  it("lists nothing while the signed-in account isn't known", () => {
    expect(upNext([{ project: project("billing"), tasks: [task("PAY-1")] }], null)).toEqual([]);
  });
});
