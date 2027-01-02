import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Settings2 } from "lucide-react";
import { chevron } from "@/components/common/chevron";
import { phaseActivity, type StudioActivity } from "@/lib/studio-activity";
import { cn } from "@/lib/utils";
import { StepMark } from "./step-mark";
import { StudioHelp } from "./studio-help";
import { PHASES, phaseDone, phaseOf } from "./studio-steps";

/** The pages of Product Studio. */
export type StudioPageKey =
  | "current"
  | "vision"
  | "sources"
  | "evidence"
  /** Gap analysis: the old app compared with the new, its own step (it was a tab of Current apps). */
  | "parity"
  /** Plan (once named Gap analysis): what's worth building, from the gaps, vision and sources. */
  | "synthesize"
  /** The gaps a comparison proposed, waiting for an accept or reject. */
  | "review"
  /** The old name of the gap analysis, kept so links still open it. */
  | "scans"
  | "backlog"
  | "settings";
/** The backlog's views: the heatmap (the default) and the list. Older links to the others open the heatmap. */
export type BacklogMode = "nodes" | "heatmap" | "map" | "list";

/**
 * Product Studio's four steps as one thin row of chevrons over every page: ticked once done, the
 * one on screen filled, the next one to do in the accent colour. Each opens its page.
 */
export function StudioNav({
  projectId,
  page,
  view,
  settings,
}: {
  projectId: string;
  page: StudioPageKey;
  view: StudioView | undefined;
  /** Where the sidebar is behind a menu button, the row links to Studio settings too. */
  settings: boolean;
}) {
  const done = view ? phaseDone(view) : null;
  // The same work as the sidebar's dots, on the step it belongs to.
  const activity = phaseActivity(view);
  const at = phaseOf(page);
  const next = done ? PHASES.find((p) => !done[p.key])?.key : undefined;
  return (
    <nav
      aria-label="Product Studio steps"
      className="flex shrink-0 items-center gap-2 px-3 pt-2 sm:px-5"
      data-testid="studio-nav"
    >
      <ol className="flex min-w-0 flex-1">
        {PHASES.map((p, i) => {
          const here = at === p.key;
          const ticked = Boolean(done?.[p.key]);
          const busy = p.key === "compare" && view?.doc.scans[0]?.status === "running";
          return (
            <li key={p.key} className={cn("min-w-0 flex-auto sm:flex-1", i > 0 && "-ml-1")}>
              <Link
                to="/projects/$projectId/studio"
                params={{ projectId }}
                search={{ page: p.page }}
                aria-current={here ? "step" : undefined}
                title={p.about}
                style={{ clipPath: chevron(i === 0) }}
                className={cn(
                  "flex h-7 items-center justify-center gap-1.5 bg-muted text-2xs whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:underline sm:text-xs pointer-coarse:h-9",
                  i === 0 ? "pr-3 pl-2" : "pr-3 pl-4",
                  ticked && "bg-status-done/12 text-foreground",
                  p.key === next && "bg-primary/15 text-foreground",
                  here && "font-semibold text-foreground",
                  here && (ticked ? "bg-status-done/30" : "bg-primary/35"),
                )}
              >
                {/* On a phone's width the marks give way, so all four names fit. */}
                <span className="hidden min-[480px]:contents">
                  <StepMark n={i + 1} state={busy ? "now" : ticked ? "done" : "todo"} />
                </span>
                <span className="truncate">{p.label}</span>
                <WorkingDot activity={activity[p.key] ?? null} />
                {ticked && <span className="sr-only">, done</span>}
              </Link>
            </li>
          );
        })}
      </ol>
      <StudioHelp page={page} />
      {settings && (
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: "settings" }}
          aria-label="Studio settings"
          aria-current={page === "settings" ? "page" : undefined}
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground",
            page === "settings" && "bg-accent text-foreground",
          )}
        >
          <Settings2 className="size-3.5" />
        </Link>
      )}
    </nav>
  );
}

/** A quiet dot on a step whose work runs now (or stopped on an error), its words on hover. */
function WorkingDot({ activity }: { activity: StudioActivity | null }) {
  if (!activity) return null;
  const failed = activity.state === "failed";
  return (
    <span
      role="img"
      aria-label={activity.text}
      title={activity.text}
      data-testid="studio-step-activity"
      className="relative flex size-2 shrink-0 items-center justify-center"
    >
      {!failed && (
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/50 motion-reduce:animate-none" />
      )}
      <span
        className={cn("relative size-1.5 rounded-full", failed ? "bg-status-failed" : "bg-primary")}
      />
    </span>
  );
}
