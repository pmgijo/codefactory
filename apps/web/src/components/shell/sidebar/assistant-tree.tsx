import type { Project, Session } from "@codefactory/contracts";
import { Bot, ChevronRight } from "lucide-react";
import { useState } from "react";
import { StatusDot } from "@/components/common/status-dot";
import { cn } from "@/lib/utils";
import { childRow, grandchildGroup, NavRow, rowBase } from "./nav-row";
import { SessionRow } from "./session-row";

const LIMIT = 5;

/**
 * A project's Assistant with its worker sessions as a tree: the Assistant row opens its chat, the
 * chevron folds the workers beneath it. Open by default, so running work is always in view.
 */
export function AssistantTree({
  project,
  assistant,
  workers,
}: {
  project: Project;
  assistant: Session | undefined;
  workers: Session[];
}) {
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? workers : workers.slice(0, LIMIT);
  const waiting = workers.some((s) => s.status === "waiting");
  return (
    <>
      <div className="relative flex items-center">
        <NavRow
          href={`/projects/${project.id}/pm`}
          link={{ to: "/projects/$projectId/pm", params: { projectId: project.id } }}
          className={cn(childRow, "pr-8")}
        >
          <Bot className="size-3.5 shrink-0 text-primary/80" />
          <span className="flex-1 truncate">Assistant</span>
          {workers.length > 0 && (
            <span
              className="text-3xs text-muted-foreground tabular-nums"
              data-testid="sidebar-assistant-workers"
            >
              {workers.length}
            </span>
          )}
          {!open && waiting && <span className="size-1.5 rounded-full bg-status-waiting" />}
          {assistant && <StatusDot status={assistant.status} />}
        </NavRow>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="absolute right-1 flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-border hover:text-foreground"
          aria-label={open ? `Hide ${project.name} sessions` : `Show ${project.name} sessions`}
          aria-expanded={open}
        >
          <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
        </button>
      </div>
      {open && workers.length > 0 && (
        <div className={grandchildGroup}>
          {visible.map((s) => (
            <SessionRow key={s.id} session={s} nested />
          ))}
          {workers.length > LIMIT && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className={cn(rowBase, "h-7 pl-2 text-xs text-muted-foreground")}
            >
              {showAll ? "Show less" : `Show ${workers.length - LIMIT} more`}
            </button>
          )}
        </div>
      )}
    </>
  );
}
