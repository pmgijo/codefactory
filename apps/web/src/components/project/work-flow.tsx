import type { FactoryStatus } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { MonitorPlay } from "lucide-react";
import { chevron } from "@/components/common/chevron";
import { Button } from "@/components/ui/button";
import { useFactoryStatus } from "@/lib/factory";
import { cn } from "@/lib/utils";

export interface FlowStep {
  key: "queued" | "building" | "checking" | "merged";
  label: string;
  n: number;
  about: string;
}

/** The factory's work by where it is, in the order it moves. */
export function flowSteps(status: FactoryStatus): FlowStep[] {
  const at = (stage: string) => status.inProgress.filter((i) => i.stage === stage).length;
  return [
    {
      key: "queued",
      label: "Queued",
      n: status.backlog.length,
      about: "Waiting for a free agent",
    },
    { key: "building", label: "Building", n: at("building"), about: "Agents are building it" },
    {
      key: "checking",
      label: "Checking",
      n: at("verifying"),
      about: "Review, tests and the other merge checks",
    },
    { key: "merged", label: "Merged today", n: status.mergesToday, about: "Merged today" },
  ];
}

/** A factory project's work as one thin row of chevrons, each step with how much is in it,
 * and the way to the factory view. */
export function WorkFlow({ projectId, className }: { projectId: string; className?: string }) {
  const { data } = useFactoryStatus(projectId);
  if (!data) return null;
  return (
    <nav
      aria-label="Work by step"
      className={cn("flex items-center gap-2", className)}
      data-testid="work-flow"
    >
      <ol className="flex min-w-0 flex-1">
        {flowSteps(data).map((s, i) => (
          <li key={s.key} className={cn("min-w-0 flex-auto sm:flex-1", i > 0 && "-ml-1")}>
            <Link
              to="/projects/$projectId"
              params={{ projectId }}
              search={{ tab: s.key === "merged" ? "github" : "factory" }}
              title={s.about}
              style={{ clipPath: chevron(i === 0) }}
              className={cn(
                "flex h-7 items-center justify-center gap-1 bg-muted pr-2.5 sm:gap-1.5 sm:pr-3 text-2xs whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline sm:text-xs pointer-coarse:h-9",
                i === 0 ? "pl-1.5" : "pl-3.5 sm:pl-4",
                s.n > 0 && "text-foreground",
                s.n > 0 && s.key === "queued" && "bg-primary/15",
                s.n > 0 && (s.key === "building" || s.key === "checking") && "bg-status-running/20",
                s.n > 0 && s.key === "merged" && "bg-status-done/20",
              )}
            >
              <span className="truncate">
                {s.key === "merged" ? (
                  <>
                    Merged<span className="hidden sm:inline"> today</span>
                  </>
                ) : (
                  s.label
                )}
              </span>
              <span className="font-semibold tabular-nums">{s.n}</span>
            </Link>
          </li>
        ))}
      </ol>
      <Button
        size="icon-sm"
        variant="ghost"
        className="hidden shrink-0 text-muted-foreground sm:inline-flex"
        title="Factory view"
        asChild
      >
        <Link
          to="/projects/$projectId/factory/view"
          params={{ projectId }}
          aria-label="Factory view"
          data-testid="open-factory-view"
        >
          <MonitorPlay />
        </Link>
      </Button>
    </nav>
  );
}
