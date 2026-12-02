import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { StatusDot } from "@/components/common/status-dot";
import type { StripTab } from "@/lib/session-tabs";
import { cn } from "@/lib/utils";

/** Every tab on the strip (Home and each session): its own edge and a soft fill, light and dark. */
export const TAB_CLASS =
  "group/tab relative flex h-8 min-w-0 items-center rounded-t-lg border border-b-0 border-sidebar-border bg-sidebar-accent/45 text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";

/**
 * The open tab: outlined in the accent on its top and sides, it sits above the strip's accent
 * line (z-10, the page's background) and so opens into the page.
 */
export const TAB_ACTIVE_CLASS =
  "z-10 h-[33px] border-primary bg-background font-semibold text-foreground hover:bg-background dark:border-primary dark:bg-background dark:hover:bg-background";

/**
 * A tab that waits on you, not open: an amber edge and fill so it stands out on the strip, with
 * what it needs said on it.
 */
export const TAB_NEEDS_YOU_CLASS =
  "border-status-waiting/60 bg-status-waiting/15 text-foreground hover:bg-status-waiting/25 dark:border-status-waiting/60 dark:bg-status-waiting/15 dark:hover:bg-status-waiting/25";

const NEED_LABEL = { spec: "Approve spec", answer: "Needs you" } as const;

/**
 * One tab of the session strip. A tab that waits on you (a spec to approve, a question or an
 * approval) is lit in amber and says so, and has no close button: it stays until you act, so
 * nothing that needs you can be hidden.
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
  const { session, waiting, need } = tab;
  const title = session.title ?? session.purpose;
  // The open tab is always on screen, however many there are.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <div
      ref={ref}
      data-session-id={session.id}
      data-waiting={waiting || undefined}
      className={cn(
        // Every tab reads as a tab: its own edge and a soft fill on the strip, in light and dark.
        TAB_CLASS,
        // Tabs share the strip: each is up to 15rem and gives way down to 7rem as more open, and
        // its parts give way with it (a container: the project goes first, then the need's words).
        "@container/tab max-w-[15rem] min-w-[7rem] flex-1 basis-[15rem]",
        // The open one is outlined in the accent on its top and sides and opens into the page: it
        // sits above the strip's accent line (z-10, the page's background), hiding it under itself.
        active && TAB_ACTIVE_CLASS,
        need && !active && TAB_NEEDS_YOU_CLASS,
      )}
    >
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.id }}
        title={`${title} · ${projectName}${need ? ` · ${NEED_LABEL[need]}` : ""}`}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-t-lg py-1 pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
      >
        <StatusDot status={session.status} />
        <span className="truncate">{title}</span>
        {need ? (
          <span
            data-testid="tab-need"
            className="flex shrink-0 items-center gap-1 rounded-full bg-status-waiting p-1 text-3xs font-semibold text-black/80 @[11rem]/tab:px-1.5 @[11rem]/tab:py-px"
          >
            <span className="size-1.5 animate-pulse rounded-full bg-black/60 motion-reduce:animate-none" />
            {/* A narrow tab keeps the amber dot; the words come back when there is room. */}
            <span className="hidden @[11rem]/tab:inline">{NEED_LABEL[need]}</span>
          </span>
        ) : (
          <span className="hidden shrink-0 text-3xs font-normal text-muted-foreground @[13rem]/tab:inline">
            {projectName}
          </span>
        )}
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
