import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import type { StripTab } from "@/lib/session-tabs";
import { cn } from "@/lib/utils";

/**
 * One tab of the session strip. A tab that waits on you has no close button: it stays until
 * the session is answered, so nothing that needs you can be hidden.
 */
export function SessionTab({
  tab,
  active,
  projectName,
  onClose,
}: {
  tab: StripTab;
  active: boolean;
  projectName: string;
  onClose: () => void;
}) {
  const { session, waiting } = tab;
  const title = session.title ?? session.purpose;
  return (
    <div
      data-session-id={session.id}
      data-waiting={waiting || undefined}
      className={cn(
        // Every tab reads as a tab: its own edge and a soft fill on the strip, in light and dark.
        "group/tab relative flex h-8 min-w-0 max-w-[15rem] shrink-0 items-center rounded-t-lg border border-b-0 border-sidebar-border bg-sidebar-accent/45 text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]",
        // The open one joins the page below it, with an accent along its top edge.
        active &&
          "-mb-px h-[33px] border-border bg-background font-semibold text-foreground shadow-[0_-1px_3px_rgb(0_0_0/0.06)] before:absolute before:inset-x-2 before:top-0 before:h-0.5 before:rounded-b-full before:bg-primary hover:bg-background dark:border-white/15 dark:bg-background dark:hover:bg-background",
      )}
    >
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.id }}
        title={`${title} · ${projectName}`}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-t-lg py-1 pr-1 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
      >
        <StatusDot status={session.status} />
        <span className="truncate">{title}</span>
        <span className="hidden shrink-0 text-3xs font-normal text-muted-foreground lg:inline">
          {projectName}
        </span>
      </Link>
      {waiting ? (
        <span className="w-2 shrink-0" />
      ) : (
        <button
          type="button"
          aria-label={`Close ${title}`}
          onClick={onClose}
          className={cn(
            "mr-1 flex size-5 shrink-0 items-center justify-center rounded-sm opacity-0 outline-none hover:bg-sidebar-border focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring group-hover/tab:opacity-60 group-hover/tab:hover:opacity-100 pointer-coarse:size-8 pointer-coarse:opacity-60",
            active && "opacity-60",
          )}
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}
