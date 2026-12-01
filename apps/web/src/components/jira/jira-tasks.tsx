import {
  type JiraStatusCategory,
  type JiraTask,
  jiraTaskIsMine,
  type Project,
} from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Play, RefreshCw, Search, SquareKanban } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { useNow } from "@/components/factory-view/hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ageShort } from "@/lib/format";
import { useJiraRefresh, useJiraStatus, useJiraTasks } from "@/lib/jira";
import { platform } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { newSessionDraftKey, useComposerStore } from "@/stores/composer";
import { useNewSessionStore } from "@/stores/new-session";
import { JiraSignIn } from "./jira-settings";

/**
 * Project page > Jira (`docs/jira-issue-source.md`): the linked Jira space's open tasks, newest
 * updated first, to pick work from. **Start session** opens New session with the task's key,
 * summary and link written in, and the work key `jira:<KEY>`, so the session is tied to the task.
 */

const CATEGORY: Record<JiraStatusCategory, string> = {
  todo: "bg-muted text-muted-foreground",
  in_progress: "bg-status-running/15 text-status-running",
  done: "bg-status-done/15 text-status-done",
  unknown: "bg-muted text-muted-foreground",
};

/** What New session starts with for a task. */
export function taskPrompt(task: JiraTask): string {
  const facts = [task.type, task.priority && `${task.priority} priority`, task.status]
    .filter(Boolean)
    .join(" · ");
  return [
    `Jira task ${task.key}: ${task.summary}`,
    task.url,
    facts,
    "",
    "Read the task in Jira before you start, and work on it in this session.",
  ].join("\n");
}

function TaskRow({
  task,
  onStart,
  now,
  forCodeFactory,
}: {
  task: JiraTask;
  onStart: () => void;
  now: number;
  /** Assigned to you and labelled: CodeFactory takes it on by itself. */
  forCodeFactory: boolean;
}) {
  return (
    <li
      // On a narrow screen the summary takes its own line and the rest wraps under it.
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5 hover:bg-accent/40"
      data-testid="jira-task"
      data-key={task.key}
    >
      <button
        type="button"
        onClick={() => platform.openExternal(task.url)}
        className="group flex w-20 shrink-0 items-center gap-1 font-mono text-2xs text-primary hover:underline"
        title={`Open ${task.key} in Jira`}
      >
        {task.key}
        <ExternalLink className="size-3 opacity-0 group-hover:opacity-100" />
      </button>
      <div className="min-w-0 flex-1 basis-56">
        <div className="truncate text-[13px]" title={task.summary}>
          {task.summary}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-3xs text-muted-foreground">
          {task.type && <span>{task.type}</span>}
          {task.priority && <span>· {task.priority}</span>}
          <span>· {task.assignee ?? "Unassigned"}</span>
          {task.labels.length > 0 && <span className="truncate">· {task.labels.join(", ")}</span>}
          {forCodeFactory && (
            <span
              className="text-status-running"
              title="Assigned to you and labelled codefactory: CodeFactory takes it on (the factory, or triage when it is on)"
              data-testid="jira-task-for-codefactory"
            >
              · For CodeFactory
            </span>
          )}
        </div>
      </div>
      <span
        className={cn(
          "shrink-0 rounded-full px-2 py-0.5 text-3xs font-medium",
          CATEGORY[task.statusCategory],
        )}
      >
        {task.status}
      </span>
      <span className="hidden w-10 shrink-0 text-right text-3xs text-muted-foreground tabular-nums sm:block">
        {task.updatedAt ? ageShort(task.updatedAt, now) : ""}
      </span>
      <Button
        size="xs"
        variant="outline"
        onClick={onStart}
        aria-label={`Start a session for ${task.key}`}
      >
        <Play /> Start session
      </Button>
    </li>
  );
}

export function ProjectJira({ project }: { project: Project }) {
  const { data, isLoading } = useJiraTasks(project.id);
  const { data: status } = useJiraStatus();
  const refresh = useJiraRefresh(project.id);
  const navigate = useNavigate();
  const now = useNow();
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const me = data?.me ?? null;
  const tasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = (data?.tasks ?? []).filter((t) => !mine || (me !== null && t.assigneeId === me));
    if (!q) return all;
    return all.filter((t) =>
      [t.key, t.summary, t.status, t.type, t.assignee, ...t.labels]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [data?.tasks, query, mine, me]);

  if (!project.jira) {
    return (
      <EmptyState icon={<SquareKanban />} title="Not linked to Jira" className="py-16">
        Link this project to a Jira space in{" "}
        <Link
          to="/projects/$projectId"
          params={{ projectId: project.id }}
          search={{ tab: "settings" }}
          className="underline underline-offset-2"
        >
          Settings
        </Link>{" "}
        to list its tasks here.
      </EmptyState>
    );
  }

  const start = (task: JiraTask) => {
    useComposerStore.getState().setText(newSessionDraftKey(project.id), taskPrompt(task));
    useNewSessionStore.getState().setWorkKey(project.id, `jira:${task.key}`);
    void navigate({ to: "/projects/$projectId/new", params: { projectId: project.id } });
  };

  return (
    <div className="space-y-4" data-testid="project-jira-tasks">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h2 className="text-sm font-semibold">
            {project.jira.projectKey}{" "}
            <span className="font-normal text-muted-foreground">on {project.jira.site}</span>
          </h2>
          <p className="text-3xs text-muted-foreground">
            {data?.syncedAt ? `Read ${ageShort(data.syncedAt, now)} ago` : "Not read yet"}
            {project.jira.jql && <span className="font-mono"> · {project.jira.jql}</span>}
          </p>
        </div>
        <Button
          size="sm"
          variant={mine ? "secondary" : "ghost"}
          className="ml-auto"
          aria-pressed={mine}
          disabled={me === null}
          title={
            me === null ? "Sign in to Atlassian to see your tasks" : "Only tasks assigned to you"
          }
          onClick={() => setMine((v) => !v)}
          data-testid="jira-mine"
        >
          Mine
        </Button>
        <div className="relative w-full max-w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tasks"
            className="h-8 pl-8 text-xs"
            aria-label="Filter tasks"
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          <RefreshCw className={cn(refresh.isPending && "motion-safe:animate-spin")} /> Refresh
        </Button>
      </div>

      {status && status.state !== "connected" && (
        <div className="rounded-lg border border-border">
          <JiraSignIn />
        </div>
      )}
      {data?.error && status?.state === "connected" && (
        <p className="rounded-md border border-status-failed/30 bg-status-failed/[0.06] px-3 py-2 text-2xs text-status-failed">
          The last read failed: {data.error}
        </p>
      )}

      {isLoading ? (
        <Skeleton className="h-40" />
      ) : tasks.length === 0 ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          {query ? "No task matches the filter." : "No open tasks match this project's link."}
        </p>
      ) : (
        <ul
          className="divide-y divide-border rounded-lg border border-border"
          aria-label="Jira tasks"
        >
          {tasks.map((t) => (
            <TaskRow
              key={t.key}
              task={t}
              now={now}
              onStart={() => start(t)}
              forCodeFactory={jiraTaskIsMine(t, me)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
