import { Link, useRouterState } from "@tanstack/react-router";
import { ChartColumnBig, House, Inbox, Search } from "lucide-react";
import { Hotkey } from "@/components/common/bits";
import { StatusDot } from "@/components/common/status-dot";
import { TodaySpend } from "@/components/usage/today-spend";
import { useSnapshot } from "@/lib/queries";
import { formatCombo, shortcut } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { Logo } from "../logo";
import { BarActions } from "./bar-actions";
import { barItem, barItemActive } from "./bar-item";
import { ProjectSwitcher } from "./project-switcher";

/** A top-bar link that shows as the open page when the path is (or, if not exact, starts with) `to`. */
function BarLink({
  to,
  exact = true,
  label,
  children,
}: {
  to: "/" | "/inbox" | "/reports";
  exact?: boolean;
  label?: string;
  children: React.ReactNode;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = exact ? pathname === to : pathname.startsWith(to);
  return (
    <Link
      to={to}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={cn(barItem, active && barItemActive)}
    >
      {children}
    </Link>
  );
}

/**
 * The bar across the top of the app (§13), in place of a left sidebar: Home, the project
 * switcher, search (Ctrl K), the Inbox with its count, today's spend, and the app's actions.
 * Everything else is reached from the project switcher, the session strip below the bar, or
 * the command palette. Phones and portrait tablets use a menu drawer instead (`MobileNavDrawer`).
 */
export function TopBar() {
  const { data } = useSnapshot();
  const openPalette = useUiStore((s) => s.setPaletteOpen);
  const inbox = data?.inbox.filter((i) => i.status === "open") ?? [];
  const urgent = inbox.some((i) => i.kind === "approval" || i.kind === "question");
  const orchestrator = data?.sessions.findLast((s) => s.role === "orchestrator" && !s.archivedAt);

  return (
    <header
      data-testid="top-bar"
      className="flex h-12 shrink-0 items-center gap-1 border-b border-sidebar-border bg-sidebar px-3 text-sidebar-foreground"
    >
      <Link
        to="/"
        aria-label="CodeFactory home"
        className="mr-1 flex shrink-0 items-center gap-2 rounded-md p-1 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <Logo className="size-[22px]" />
        <span className="hidden text-[15px] font-semibold tracking-tight whitespace-nowrap sm:inline">
          CodeFactory
        </span>
      </Link>
      <BarLink to="/">
        <House className="size-4 text-muted-foreground" />
        <span className="hidden sm:inline">Home</span>
        {orchestrator && <StatusDot status={orchestrator.status} />}
      </BarLink>
      <ProjectSwitcher />
      <button
        type="button"
        onClick={() => openPalette(true)}
        aria-label="Search or run"
        className="mx-auto flex h-8 w-full max-w-md min-w-0 items-center gap-2 rounded-md border border-sidebar-border bg-background/40 px-2.5 text-[13px] text-muted-foreground shadow-xs transition-colors hover:border-input hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none pointer-coarse:h-10"
      >
        <Search className="size-3.5 shrink-0" />
        <span className="truncate">Search, jump to a session or run…</span>
        <Hotkey keys={formatCombo(shortcut("palette").combo)} className="ml-auto shrink-0" />
      </button>
      <BarLink to="/inbox" label={inbox.length > 0 ? `Inbox, ${inbox.length} open` : "Inbox"}>
        <Inbox className="size-4 text-muted-foreground" />
        <span className="hidden sm:inline">Inbox</span>
        {inbox.length > 0 && (
          <span
            data-testid="sidebar-inbox-count"
            className={cn(
              "flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-3xs font-semibold tabular-nums",
              urgent
                ? "bg-status-waiting text-black/80"
                : "bg-sidebar-accent text-sidebar-foreground",
            )}
          >
            {inbox.length}
          </span>
        )}
      </BarLink>
      <BarLink to="/reports" exact={false} label="Usage">
        <ChartColumnBig className="size-4 text-muted-foreground" />
        <span className="hidden sm:inline">Usage</span>
        <span className="hidden lg:inline">
          <TodaySpend />
        </span>
      </BarLink>
      <BarActions />
    </header>
  );
}
