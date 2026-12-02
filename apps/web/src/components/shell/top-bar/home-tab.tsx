import { Link, useRouterState } from "@tanstack/react-router";
import { House } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { TAB_ACTIVE_CLASS, TAB_CLASS } from "./session-tab";

/**
 * Home as the strip's first tab (§13): always there and never closed, open while Home is on
 * screen, with Chief's status beside it as the top bar's Home button had.
 */
export function HomeTab() {
  const active = useRouterState({ select: (s) => s.location.pathname === "/" });
  const chief = useSnapshotData(
    (s) => s.sessions.findLast((x) => x.role === "orchestrator" && !x.archivedAt),
    undefined,
  );
  return (
    <div className={cn(TAB_CLASS, "max-w-none", active && TAB_ACTIVE_CLASS)} data-testid="home-tab">
      <Link
        to="/"
        aria-current={active ? "page" : undefined}
        className="flex items-center gap-2 rounded-t-lg py-1 pr-3 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:py-2"
      >
        <House className="size-3.5" />
        <span>Home</span>
        {chief && <StatusDot status={chief.status} />}
      </Link>
    </div>
  );
}
