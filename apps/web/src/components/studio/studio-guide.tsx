import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { StepMark } from "./step-mark";
import type { StudioPageKey } from "./studio-nav";
import { existingDone, phaseOf } from "./studio-steps";
import { synthInputs } from "./synth-inputs";

/** What each page is, in one plain line for someone who has never seen it. */
const ABOUT: Record<StudioPageKey, string> = {
  current: "What people already have today, and what this project's code does so far.",
  vision:
    "Start here: where the product should end up. Gaps are measured against its goals, so be specific.",
  sources:
    "What documents and people say the product needs. Each is read into short findings. Optional.",
  evidence:
    "Every finding read from your sources and code. Dismiss one to leave it out of the next comparison.",
  synthesize:
    "Finds what's missing against your target vision and sources, and proves each gap in the code.",
  scans:
    "Compares what exists with your target vision and sources, and proposes only the gaps worth closing.",
  review: "The gaps found, most valuable first. Only what you accept becomes work.",
  backlog: "What's built, what's missing, and the work you accepted, ready to send to be built.",
  settings: "How Product Studio runs, what it has used, and what it keeps on this machine.",
};

/** Discovery's three pages, each ticked once it holds something, with what it holds. */
function UnderstandTabs({
  projectId,
  view,
  page,
}: {
  projectId: string;
  view: StudioView;
  page: StudioPageKey;
}) {
  const at = page === "evidence" ? "sources" : page;
  return (
    <ol
      className="flex shrink-0 items-stretch gap-1.5 overflow-x-auto border-b border-border px-5 pt-1 pb-2.5 scroll-thin"
      aria-label="Discovery"
    >
      {/* Discovery's pages: the old app lives on What exists beside the new one. */}
      {synthInputs(view)
        .filter((i) => i.key !== "old")
        .map((i, n) => {
          const here = i.page === at;
          const done = i.page === "current" ? existingDone(view) : i.ready;
          return (
            <li key={i.page} className="flex shrink-0">
              <Link
                to="/projects/$projectId/studio"
                params={{ projectId }}
                search={{ page: i.page }}
                aria-current={here ? "step" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] whitespace-nowrap shadow-xs transition-colors",
                  here
                    ? "border-primary bg-primary/10 font-semibold text-primary ring-1 ring-primary/40"
                    : "border-foreground/20 bg-card font-medium text-foreground hover:border-foreground/45 hover:bg-accent",
                )}
              >
                <StepMark n={n + 1} state={done ? "done" : "todo"} />
                {i.key === "new" ? "What exists" : i.label}
                <span className="hidden text-xs font-normal text-muted-foreground sm:inline">
                  {i.value}
                </span>
              </Link>
            </li>
          );
        })}
    </ol>
  );
}

/**
 * The top of every studio page, under its header: Discovery's three pages when on one of them,
 * then one plain line on what the page is.
 * `children` add to that line's block (counts, a note).
 */
export function StudioGuide({
  projectId,
  view,
  page,
  children,
}: {
  projectId: string;
  view: StudioView;
  page: StudioPageKey;
  children?: ReactNode;
}) {
  const tabs = phaseOf(page) === "understand";
  return (
    <>
      <div
        className={cn("shrink-0 space-y-1.5 px-5", tabs ? "pb-1" : "border-b border-border pb-2.5")}
        data-testid="studio-guide"
      >
        <p className="text-xs text-muted-foreground" data-testid="studio-about">
          {ABOUT[page]}
        </p>
        {children}
      </div>
      {tabs && <UnderstandTabs projectId={projectId} view={view} page={page} />}
    </>
  );
}
