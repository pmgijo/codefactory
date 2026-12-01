import type { Session } from "@codefactory/contracts";
import { useMemo } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { type RailSegment, railSegments } from "@/lib/rail-steps";
import { cn } from "@/lib/utils";
import { GATE_LABEL } from "./gate-node";
import { HeadlineText, SessionHeadlineAction, TONE_BG } from "./rail-headline";
import { sessionStepLabel, useSessionRail } from "./use-session-rail";

/**
 * The rail under a session's header (gated flows §16.5): one line about 36px tall with the
 * headline, a thin bar with one segment per step in its node's colour, and the headline's action.
 * The full stepper is in the GitHub panel's "Gates and review".
 */

function Segment({ segment }: { segment: RailSegment }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={segment.text}
          aria-current={segment.current ? "step" : undefined}
          data-testid="rail-segment"
          data-step={segment.step}
          data-state={segment.state}
          // The button is taller than the bar it draws, so it is easy to point at.
          className="group flex h-4 min-w-0 flex-1 items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            aria-hidden
            className={cn(
              "h-1 w-full rounded-full motion-safe:transition-colors motion-safe:duration-500",
              segment.state === "locked" ? "bg-border" : TONE_BG[segment.tone],
              segment.state === "skipped" || segment.state === "off" ? "opacity-50" : null,
              // The step the work is at stands a little taller.
              segment.current && "h-2",
              (segment.state === "working" || segment.state === "checking") &&
                "motion-safe:animate-pulse",
            )}
          />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72">
        {segment.text}
      </TooltipContent>
    </Tooltip>
  );
}

export function SessionRailBar({ session }: { session: Session }) {
  const rail = useSessionRail(session);
  const segments = useMemo(
    () => railSegments(rail.trail, sessionStepLabel, (s) => GATE_LABEL[s]),
    [rail.trail],
  );
  return (
    <div className="flex h-9 min-w-0 items-center gap-3" data-testid="session-rail-bar">
      <HeadlineText headline={rail.headline} className="min-w-0 flex-1" />
      <TooltipProvider delayDuration={150}>
        <ol
          aria-label="Steps"
          className="flex w-[clamp(7rem,24%,13rem)] shrink-0 items-center gap-1"
        >
          {segments.map((s) => (
            <li key={s.step} className="flex min-w-0 flex-1">
              <Segment segment={s} />
            </li>
          ))}
        </ol>
      </TooltipProvider>
      <SessionHeadlineAction session={session} rail={rail} />
    </div>
  );
}
