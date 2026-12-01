import type { JiraStatusCategory, JiraTask } from "@codefactory/contracts";
import { ChevronRight, ExternalLink, Play } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { ageShort } from "@/lib/format";
import { platform } from "@/lib/platform";
import { cn } from "@/lib/utils";

/**
 * One task on the project's Jira tab (`docs/jira-issue-source.md`): a line with its key, summary,
 * status and Start session, which opens to the task's details: its description as Jira has it
 * (plain text), and its type, priority, status, assignee, reporter, labels and last change.
 */

const CATEGORY: Record<JiraStatusCategory, string> = {
  todo: "bg-muted text-muted-foreground",
  in_progress: "bg-status-running/15 text-status-running",
  done: "bg-status-done/15 text-status-done",
  unknown: "bg-muted text-muted-foreground",
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-3xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-2xs">{children}</dd>
    </div>
  );
}

function Details({ id, task, now, forCodeFactory }: DetailsProps) {
  return (
    <div
      id={id}
      className="basis-full space-y-3 rounded-md border border-border/70 bg-muted/30 px-3 py-2.5 sm:ml-[5.75rem]"
      data-testid="jira-task-details"
    >
      {task.description ? (
        <p
          className="max-h-72 overflow-y-auto text-[12.5px] leading-relaxed whitespace-pre-wrap scroll-thin"
          data-testid="jira-task-description"
        >
          {task.description}
        </p>
      ) : (
        <p className="text-2xs text-muted-foreground italic">No description in Jira.</p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Fact label="Type">{task.type ?? "—"}</Fact>
        <Fact label="Priority">{task.priority ?? "—"}</Fact>
        <Fact label="Status">{task.status}</Fact>
        <Fact label="Updated">
          {task.updatedAt ? (
            <span title={new Date(task.updatedAt).toLocaleString()}>
              {ageShort(task.updatedAt, now)} ago
            </span>
          ) : (
            "—"
          )}
        </Fact>
        <Fact label="Assignee">{task.assignee ?? "Unassigned"}</Fact>
        <Fact label="Reporter">{task.reporter ?? "—"}</Fact>
        <Fact label="Labels">{task.labels.length > 0 ? task.labels.join(", ") : "—"}</Fact>
      </dl>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-3xs">
        <button
          type="button"
          onClick={() => platform.openExternal(task.url)}
          className="inline-flex items-center gap-1 text-primary hover:underline"
        >
          Open {task.key} in Jira <ExternalLink className="size-3" />
        </button>
        {forCodeFactory && (
          <span className="text-status-running">
            Assigned to you and labelled codefactory: CodeFactory takes it on by itself.
          </span>
        )}
      </div>
    </div>
  );
}

interface DetailsProps {
  id: string;
  task: JiraTask;
  now: number;
  forCodeFactory: boolean;
}

export function JiraTaskRow({
  task,
  onStart,
  now,
  forCodeFactory,
  open,
  onToggle,
}: {
  task: JiraTask;
  onStart: () => void;
  now: number;
  /** Assigned to you and labelled: CodeFactory takes it on by itself. */
  forCodeFactory: boolean;
  /** The details are showing. */
  open: boolean;
  onToggle: () => void;
}) {
  const detailsId = useId();
  return (
    <li
      // On a narrow screen the summary takes its own line and the rest wraps under it.
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5",
        open ? "bg-accent/30" : "hover:bg-accent/40",
      )}
      data-testid="jira-task"
      data-key={task.key}
      data-open={open || undefined}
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
      {/* The summary opens and closes the details. */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={detailsId}
        className="group flex min-w-0 flex-1 basis-56 items-start gap-1.5 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="jira-task-toggle"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "mt-0.5 size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn("block text-[13px] group-hover:underline", !open && "truncate")}
            title={open ? undefined : task.summary}
          >
            {task.summary}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-3xs text-muted-foreground">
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
          </span>
        </span>
      </button>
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
      {open && <Details id={detailsId} task={task} now={now} forCodeFactory={forCodeFactory} />}
    </li>
  );
}
