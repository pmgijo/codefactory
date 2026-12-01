import type { JiraTask, Project } from "@codefactory/contracts";
import { useQueries } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { SquareKanban } from "lucide-react";
import { useMemo } from "react";
import { SectionLabel } from "@/components/common/bits";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { useClient } from "@/lib/api";
import { ageShort } from "@/lib/format";
import { useJiraStatus } from "@/lib/jira";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * Home > What's going on: the Jira tasks coming up for you (`docs/jira-issue-source.md`). Once
 * CodeFactory is signed in to Atlassian, the open tasks assigned to you in every linked project,
 * newest changes first, a few at most; each opens its project's Jira tab. Hidden while you aren't
 * signed in, no project is linked, or nothing is assigned to you.
 */

const SHOWN = 5;
const NO_PROJECTS: Project[] = [];

/** The open tasks assigned to `me` across projects, newest changes first. */
export function upNext(
  lists: ReadonlyArray<{ project: Project; tasks: readonly JiraTask[] }>,
  me: string | null,
): Array<{ project: Project; task: JiraTask }> {
  if (me === null) return [];
  return lists
    .flatMap(({ project, tasks }) =>
      tasks
        .filter((t) => t.assigneeId === me && t.statusCategory !== "done")
        .map((task) => ({ project, task })),
    )
    .sort((a, b) => (b.task.updatedAt ?? "").localeCompare(a.task.updatedAt ?? ""));
}

export function UpNextJira() {
  const client = useClient();
  const { data: status } = useJiraStatus();
  const projects = useSnapshotData(
    (s) => s.projects.filter((p) => p.jira && !p.archivedAt),
    NO_PROJECTS,
  );
  const connected = status?.state === "connected";
  // The same queries as the projects' Jira tabs, so opening one shows the list at once.
  const lists = useQueries({
    queries: projects.map((p) => ({
      queryKey: ["jira", "tasks", p.id] as const,
      queryFn: () => client.jira.tasks(p.id),
      enabled: connected,
      refetchInterval: 60_000,
    })),
  });
  const me = status?.account?.accountId ?? lists.find((q) => q.data?.me)?.data?.me ?? null;
  const key = lists.map((q) => q.dataUpdatedAt).join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the lists' data.
  const rows = useMemo(
    () =>
      upNext(
        projects.flatMap((project, i) => {
          const data = lists[i]?.data;
          return data ? [{ project, tasks: data.tasks }] : [];
        }),
        me,
      ),
    [projects, key, me],
  );
  if (!connected || rows.length === 0) return null;
  const more = rows.length - SHOWN;
  return (
    <section aria-label="Up next in Jira" data-testid="home-jira">
      <SectionLabel className="mb-2 flex items-center gap-2">
        Up next in Jira
        <span className="rounded-full bg-muted px-1.5 text-muted-foreground tabular-nums">
          {rows.length}
        </span>
      </SectionLabel>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {rows.slice(0, SHOWN).map(({ project, task }) => (
          <li key={`${project.id}:${task.key}`}>
            <Link
              to="/projects/$projectId"
              params={{ projectId: project.id }}
              search={{ tab: "jira" }}
              className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-accent/40"
              title={`Open ${project.name}'s Jira tab`}
              data-testid="home-jira-task"
            >
              <span className="flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-status-running/13 text-status-running">
                <SquareKanban className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">
                  <span className="font-mono text-2xs text-primary">{task.key}</span>{" "}
                  <span className="font-medium">{task.summary}</span>
                </span>
                <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                  <ProjectTile project={project} />
                  {project.name}
                  {task.type && <span>· {task.type}</span>}
                  {task.priority && <span>· {task.priority}</span>}
                </span>
              </span>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-3xs font-medium",
                  task.statusCategory === "in_progress"
                    ? "bg-status-running/15 text-status-running"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {task.status}
              </span>
              <span className="hidden w-8 shrink-0 text-right text-2xs text-muted-foreground tabular-nums sm:block">
                {task.updatedAt ? ageShort(task.updatedAt) : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          {more} more assigned to you, in the projects' Jira tabs
        </p>
      )}
    </section>
  );
}
