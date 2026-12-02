import { useNavigate } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { StripTab } from "@/lib/session-tabs";
import { cn } from "@/lib/utils";

/** How many session tabs open the strip's list of them. */
export const TAB_LIST_FROM = 5;

/**
 * Every open tab in one list, for a strip with many: the ones that need you first and marked,
 * then the rest in strip order, each with its project, so any tab is one pick away however
 * narrow the tabs have become.
 */
export function TabListMenu({
  tabs,
  activeId,
  projectName,
}: {
  tabs: readonly StripTab[];
  activeId: string | undefined;
  projectName: (id: string | null) => string;
}) {
  const navigate = useNavigate();
  const needing = tabs.filter((t) => t.need);
  const ordered = [...needing, ...tabs.filter((t) => !t.need)];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`All ${tabs.length} open sessions`}
          className="shrink-0 gap-1 text-muted-foreground tabular-nums"
          data-testid="tab-list"
        >
          {tabs.length}
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-80 overflow-y-auto">
        <DropdownMenuLabel>
          {tabs.length} open sessions{needing.length > 0 ? ` · ${needing.length} need you` : ""}
        </DropdownMenuLabel>
        {ordered.map(({ session, need, news }) => (
          <DropdownMenuItem
            key={session.id}
            onSelect={() =>
              void navigate({ to: "/sessions/$sessionId", params: { sessionId: session.id } })
            }
            className={cn("gap-2", session.id === activeId && "bg-accent/60 font-medium")}
          >
            <StatusDot status={session.status} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px]">{session.title ?? session.purpose}</span>
              <span className="block truncate text-3xs text-muted-foreground">
                {projectName(session.projectId)}
              </span>
            </span>
            {need && (
              <span className="shrink-0 rounded-full bg-status-waiting px-1.5 py-px text-3xs font-semibold text-black/80">
                {need === "spec" ? "Approve spec" : "Needs you"}
              </span>
            )}
            {!need && news && (
              <span
                className={cn(
                  "shrink-0 rounded-full px-1.5 py-px text-3xs font-semibold",
                  news === "done" ? "bg-status-done text-black/80" : "bg-status-failed text-white",
                )}
              >
                {news === "done" ? "Done" : "Failed"}
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
