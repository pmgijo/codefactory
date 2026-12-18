import type { Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import {
  ChevronRight,
  CircleDot,
  ExternalLink,
  FileCheck2,
  Play,
  SquareKanban,
} from "lucide-react";
import { useId, useState } from "react";
import { JiraTaskDetails } from "@/components/jira/jira-task-details";
import { Button } from "@/components/ui/button";
import { platform } from "@/lib/platform";
import { cn } from "@/lib/utils";
import type { WorkItem, WorkStatus } from "@/lib/work-items";

/** The chip saying where the work stands, in words and colour. */
function StatusChip({ status }: { status: WorkStatus }) {
  const look = (() => {
    switch (status.kind) {
      case "not_started":
        return { text: "Not started", cls: "bg-muted text-muted-foreground" };
      case "writing_spec":
        return { text: "Writing spec", cls: "bg-muted text-muted-foreground" };
      case "spec_review":
        return {
          text: status.waiting > 1 ? `${status.waiting} specs to review` : "Spec to review",
          cls: "bg-status-waiting/15 text-status-waiting",
        };
      case "in_progress":
        return { text: "In progress", cls: "bg-status-running/15 text-status-running" };
      case "pr_open":
        return {
          text: `PR #${status.session.pr?.number} open`,
          cls: "bg-status-running/15 text-status-running",
        };
      case "merged":
        return { text: "Merged", cls: "bg-status-done/15 text-status-done" };
      case "factory":
        return { text: `Factory: ${status.stage}`, cls: "bg-primary/10 text-primary" };
    }
  })();
  return (
    <span
      className={cn("shrink-0 rounded-full px-2 py-0.5 text-3xs font-medium", look.cls)}
      data-testid="work-status"
    >
      {look.text}
    </span>
  );
}

const sessionOf = (s: WorkStatus): Session | null => ("session" in s ? s.session : null);

/**
 * One issue or task on the GitHub issues or Jira tab: where it comes from, what it is, where its
 * work stands, and the one thing to do next (Start, Review spec, or open what's under way). An
 * issue's title opens it on GitHub; a Jira task's title opens its details and description here.
 */
export function WorkRow({
  item,
  status,
  projectId,
  onStart,
  onReview,
}: {
  item: WorkItem;
  status: WorkStatus;
  projectId: string;
  onStart: () => void;
  onReview: (session: Session) => void;
}) {
  const session = sessionOf(status);
  const SourceIcon = item.source === "github" ? CircleDot : SquareKanban;
  const task = item.jira;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5",
        open && "bg-accent/30",
      )}
      data-testid="work-row"
      data-open={open || undefined}
    >
      <SourceIcon
        className={cn(
          "size-3.5 shrink-0",
          item.source === "github" ? "text-status-done" : "text-chart-2",
        )}
      />
      <div className="min-w-0 flex-1">
        {task ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={detailsId}
            className="group flex w-full min-w-0 items-baseline gap-1.5 text-left"
            title={open ? `Hide ${item.label}'s details` : `Show ${item.label}'s details`}
            data-testid="work-row-toggle"
          >
            <ChevronRight
              aria-hidden
              className={cn(
                "size-3 shrink-0 self-center text-muted-foreground motion-safe:transition-transform",
                open && "rotate-90",
              )}
            />
            <span className="shrink-0 font-mono text-3xs text-muted-foreground">{item.label}</span>
            <span className={cn("text-[13px] group-hover:underline", !open && "truncate")}>
              {item.title}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => platform.openExternal(item.url)}
            className="group flex w-full min-w-0 items-baseline gap-1.5 text-left"
            title={`Open ${item.label} in GitHub`}
          >
            <span className="shrink-0 font-mono text-3xs text-muted-foreground">{item.label}</span>
            <span className="truncate text-[13px] group-hover:underline">{item.title}</span>
            <ExternalLink className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
          </button>
        )}
        {(item.tags.length > 0 || item.person) && (
          <p className="truncate text-3xs text-muted-foreground">
            {[...item.tags, item.person].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
      <StatusChip status={status} />
      {status.kind === "not_started" && (
        <Button size="xs" variant="outline" onClick={onStart} aria-label={`Start ${item.label}`}>
          <Play /> Start
        </Button>
      )}
      {status.kind === "spec_review" && session && (
        <Button
          size="xs"
          onClick={() => onReview(session)}
          aria-label={`Review the spec for ${item.label}`}
        >
          <FileCheck2 /> Review spec
        </Button>
      )}
      {session && status.kind !== "spec_review" && (
        <Button size="xs" variant="ghost" asChild>
          <Link to="/sessions/$sessionId" params={{ sessionId: session.id }}>
            Open session
          </Link>
        </Button>
      )}
      {status.kind === "factory" && (
        <Button size="xs" variant="ghost" asChild>
          <Link
            to="/projects/$projectId/factory/$itemId"
            params={{ projectId, itemId: status.item.id }}
          >
            Open item
          </Link>
        </Button>
      )}
      {task && open && (
        <div className="basis-full">
          <JiraTaskDetails id={detailsId} task={task} forCodeFactory={item.mine} />
        </div>
      )}
    </li>
  );
}
