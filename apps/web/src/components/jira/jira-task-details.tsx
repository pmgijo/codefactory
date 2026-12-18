import type { JiraTask } from "@codefactory/contracts";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useNow } from "@/components/factory-view/hooks";
import { Markdown } from "@/components/thread/markdown";
import { ageShort } from "@/lib/format";
import { platform } from "@/lib/platform";

/**
 * A Jira task's details on the project's Jira tab (`docs/jira-issue-source.md`): its description,
 * rendered (Atlassian may answer with Markdown, HTML or plain text; the shared renderer sanitizes
 * HTML and asks before opening a link), and its type, priority, status, assignee, reporter,
 * labels and last change.
 */

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-3xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-2xs">{children}</dd>
    </div>
  );
}

export function JiraTaskDetails({
  id,
  task,
  forCodeFactory,
}: {
  id: string;
  task: JiraTask;
  /** Assigned to you and labelled: CodeFactory takes it on by itself. */
  forCodeFactory: boolean;
}) {
  const now = useNow();
  return (
    <div
      id={id}
      className="space-y-3 rounded-md border border-border/70 bg-muted/30 px-3 py-2.5"
      data-testid="jira-task-details"
    >
      {task.description ? (
        <div
          className="max-h-72 overflow-y-auto text-[12.5px] leading-relaxed scroll-thin"
          data-testid="jira-task-description"
        >
          <Markdown>{task.description}</Markdown>
        </div>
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
            Assigned to you and matches this project's intake label.
          </span>
        )}
      </div>
    </div>
  );
}
