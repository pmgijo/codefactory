import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { StatusDot } from "@/components/common/status-dot";
import type { StripTab } from "@/lib/session-tabs";
import { cn } from "@/lib/utils";

/** Every tab on the strip (Home and each session): its own edge and a soft fill, light and dark. */
export const TAB_CLASS =
  "group/tab relative flex h-7 min-w-0 items-center rounded-t-md border border-b-0 border-sidebar-border bg-sidebar-accent/45 text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";

/**
 * The open tab: a hairline edge with a thin accent along its top, it sits above the strip's
 * bottom line (z-10, the page's background) and so opens into the page.
 */
export const TAB_ACTIVE_CLASS =
  "z-10 h-[31px] border-sidebar-border bg-background font-medium text-foreground shadow-[inset_0_1.5px_0_var(--primary)] hover:bg-background dark:border-white/10 dark:bg-background dark:hover:bg-background";

/**
 * A tab that waits on you, not open: an amber edge and fill so it stands out on the strip, with
 * what it needs said on it.
 */
export const TAB_NEEDS_YOU_CLASS =
  "border-status-waiting/60 bg-status-waiting/15 text-foreground hover:bg-status-waiting/25 dark:border-status-waiting/60 dark:bg-status-waiting/15 dark:hover:bg-status-waiting/25";

/**
 * What a tab says on itself: what it needs from you (amber, pulsing), or what happened while you
 * looked elsewhere (green when the agent finished, red when it failed), with its tab's colour.
 */
const BADGES = {
  spec: {
    label: "Approve spec",
    tab: TAB_NEEDS_YOU_CLASS,
    chip: "bg-status-waiting text-black/80",
    pulse: true,
  },
  answer: {
    label: "Needs you",
    tab: TAB_NEEDS_YOU_CLASS,
    chip: "bg-status-waiting text-black/80",
    pulse: true,
  },
  done: {
    label: "Done",
    tab: "border-status-done/60 bg-status-done/12 text-foreground hover:bg-status-done/20 dark:border-status-done/60 dark:bg-status-done/12 dark:hover:bg-status-done/20",
    chip: "bg-status-done text-black/80",
    pulse: false,
  },
  failed: {
    label: "Failed",
    tab: "border-status-failed/60 bg-status-failed/12 text-foreground hover:bg-status-failed/20 dark:border-status-failed/60 dark:bg-status-failed/12 dark:hover:bg-status-failed/20",
    chip: "bg-status-failed text-white",
    pulse: false,
  },
} as const;

/**
 * One tab of the session strip. A tab that waits on you (a spec to approve, a question or an
 * approval) is lit in amber and says so, and has no close button: it stays until you act, so
 * nothing that needs you can be hidden. One whose agent finished (or failed) while you looked
 * elsewhere is lit green (or red) until you open it.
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
  const { session, waiting, need, news } = tab;
  const badge = need ? BADGES[need] : news ? BADGES[news] : null;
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
        badge && !active && badge.tab,
      )}
    >
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.id }}
        title={`${title} · ${projectName}${badge ? ` · ${badge.label}` : ""}`}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-t-lg py-1 pr-1 pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
      >
        <StatusDot status={session.status} />
        <span className="truncate">{title}</span>
        {badge ? (
          <span
            data-testid="tab-need"
            className={cn(
              "flex shrink-0 items-center gap-1 rounded-full p-1 text-3xs font-semibold @[11rem]/tab:px-1.5 @[11rem]/tab:py-px",
              badge.chip,
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full bg-current opacity-60",
                badge.pulse && "animate-pulse motion-reduce:animate-none",
              )}
            />
            {/* A narrow tab keeps the coloured dot; the words come back when there is room. */}
            <span className="hidden @[11rem]/tab:inline">{badge.label}</span>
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
