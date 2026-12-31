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
  current: "What the old and new apps do today, read from their code.",
  vision:
    "Start here: where the product should end up. Gaps are measured against its goals, so be specific.",
  sources:
    "Optional. Extra documents the agents read too, like requirements, policies, process docs or SharePoint pages. Each is read into short findings; click a source to see them and dismiss any that are wrong.",
  evidence:
    "Optional. Extra documents the agents read too, like requirements, policies, process docs or SharePoint pages. Each is read into short findings; click a source to see them and dismiss any that are wrong.",
  parity: "Does the new app do what the old one did? Old code compared with new code.",
  synthesize:
    "What's worth building to reach the target? Gap analysis results plus your vision and sources, with noise and anything already in the backlog taken out.",
  scans:
    "What's worth building to reach the target? Gap analysis results plus your vision and sources, with noise and anything already in the backlog taken out.",
  review: "The gaps found, most valuable first. Only what you accept becomes work.",
  backlog: "What's built, what's missing, and the work you accepted, ready to send to be built.",
  settings: "How Product Studio runs, what it has used, and what it keeps on this machine.",
};

/** Discovery's pages in order: the inputs first, then the heavy read that leads to Gap analysis. */
const DISCOVERY = ["vision", "sources", "new"] as const;

/** One plain line under each of Discovery's pages. */
const PLAIN: Record<string, string> = {
  vision: "What you want the new app to do.",
  sources:
    "Optional. Extra documents the agents read too, like requirements, policies, process docs or SharePoint pages.",
  new: "What the old and new apps do today, read from their code.",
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
      {DISCOVERY.map((key) => synthInputs(view).find((i) => i.key === key))
        .filter((i) => i !== undefined)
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
                  "flex max-w-[19rem] items-start gap-2 rounded-lg border px-3 py-1.5 text-left text-[13px] shadow-xs transition-colors",
                  here
                    ? "border-primary bg-primary/10 font-semibold text-primary ring-1 ring-primary/40"
                    : "border-foreground/20 bg-card font-medium text-foreground hover:border-foreground/45 hover:bg-accent",
                )}
              >
                <span className="mt-0.5">
                  <StepMark n={n + 1} state={done ? "done" : "todo"} />
                </span>
                <span className="min-w-0">
                  <span className="flex items-baseline gap-2 whitespace-nowrap">
                    {i.key === "new" ? "Current apps" : i.label}
                    <span className="hidden text-xs font-normal text-muted-foreground sm:inline">
                      {i.key === "sources" && i.ready
                        ? i.value
                        : i.key === "sources"
                          ? ""
                          : i.value}
                    </span>
                  </span>
                  <span className="block text-2xs leading-snug font-normal text-muted-foreground">
                    {PLAIN[i.key]}
                  </span>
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
