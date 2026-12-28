import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { currentStateDone } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { StepMark, type StepState } from "./step-mark";
import type { StudioPageKey } from "./studio-nav";
import { pendingChanges } from "./synth-bits";
import { synthInputs } from "./synth-inputs";

type Step = "current" | "vision" | "sources" | "synthesize" | "review" | "backlog" | "factory";

const STEPS: { key: Step; label: string }[] = [
  { key: "current", label: "Current state" },
  { key: "vision", label: "Vision" },
  { key: "sources", label: "Sources" },
  { key: "synthesize", label: "Synthesize" },
  { key: "review", label: "Review" },
  { key: "backlog", label: "Backlog" },
  { key: "factory", label: "Factory" },
];

/** What each page is, in one plain line for someone who has never seen it. */
const ABOUT: Record<StudioPageKey, string> = {
  current:
    "What's already built, read from your code. Synthesize compares it with your Vision and Sources to find the gaps.",
  vision:
    "What the product is for. Synthesize ranks the gaps by these goals, and the factory checks its work against them.",
  sources:
    "What documents and people say the product needs. Each source is read into short findings for Synthesize to compare with what's already built.",
  evidence:
    "Every finding read from your sources and code, and the capability it is about. Dismiss one to leave it out. The next synthesis weighs the ones not on the map yet.",
  synthesize:
    "Compares what's already built with your Vision and Sources, and proposes changes that close the gaps.",
  scans:
    "Compares what's already built with your Vision and Sources, and proposes changes that close the gaps.",
  review:
    "What the last synthesis proposes to close the gaps. Only the changes you accept reach the backlog.",
  backlog:
    "What's built and what's still missing. Open a capability, accept the stories worth building, then hand them to the factory.",
  settings: "How Product Studio runs, what it has used, and what it keeps on this machine.",
};

/** Which steps are done, from what the studio holds. */
function done(view: StudioView): Record<Step, boolean> {
  const stories = view.doc.domains.flatMap((d) =>
    d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories)),
  );
  const ran = view.doc.scans.some((s) => s.status === "done");
  return {
    current: currentStateDone(view),
    vision: view.vision.goals.length > 0,
    sources: view.doc.sources.length > 0,
    synthesize: ran,
    review: ran && pendingChanges(view.doc).length === 0,
    backlog: stories.some((s) => s.status !== "proposed"),
    factory: stories.some((s) => s.status === "handed"),
  };
}

/** The step a page belongs to; settings belongs to none. */
const stepOf = (page: StudioPageKey): Step | null =>
  page === "evidence"
    ? "sources"
    : page === "scans"
      ? "synthesize"
      : page === "settings"
        ? null
        : page;

/** A link to a step's page; the factory has its own, outside the studio. */
function StepLink({
  projectId,
  step,
  ...rest
}: {
  projectId: string;
  step: Step;
  className?: string;
  title?: string;
  "aria-current"?: "step";
  children: ReactNode;
}) {
  const params = { projectId };
  if (step === "factory") {
    return <Link to="/projects/$projectId" params={params} search={{ tab: "factory" }} {...rest} />;
  }
  return (
    <Link to="/projects/$projectId/studio" params={params} search={{ page: step }} {...rest} />
  );
}

/**
 * The top of every studio page, under its header. One compact row holds the path (each step
 * numbered, ticked once done, with what it holds) and the page's only Next link; under it, one
 * plain line says what the page is. `children` add to that line's block (counts, a note).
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
  const d = done(view);
  const values = Object.fromEntries(synthInputs(view).map((i) => [i.page, i.value]));
  const pending = pendingChanges(view.doc).length;
  const running = view.doc.scans[0]?.status === "running";
  // New stories in the backlog since it was last opened, shown on its step until it is.
  const ready = view.doc.domains
    .flatMap((d) => d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories)))
    .filter((s) => s.status === "accepted").length;
  const seenKey = `codefactory.studio.backlogSeen.${projectId}`;
  const seen = Number(localStorage.getItem(seenKey) ?? Number.NaN);
  useEffect(() => {
    if (page === "backlog" || Number.isNaN(seen)) localStorage.setItem(seenKey, String(ready));
  }, [page, seen, seenKey, ready]);
  const fresh = page !== "backlog" && !Number.isNaN(seen) && ready > seen ? ready - seen : 0;
  const holds = (step: Step): string | null => {
    if (step === "review") return pending ? `${pending} waiting` : null;
    if (step === "backlog" && fresh) return `+${fresh} new`;
    if (step === "synthesize") return running ? "Running" : null;
    return values[step] ?? null;
  };
  const state = (step: Step): StepState =>
    step === "synthesize" && running ? "now" : d[step] ? "done" : "todo";
  const at = stepOf(page);
  // From settings, Next goes back to the first step that isn't done.
  const next = at
    ? STEPS[STEPS.findIndex((s) => s.key === at) + 1]
    : (STEPS.find((s) => !d[s.key]) ?? STEPS[5]);
  return (
    <>
      <div
        className="flex h-10 shrink-0 items-center gap-4 border-b border-border px-5"
        data-testid="studio-guide"
      >
        <ol
          className="-ml-1.5 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scroll-thin"
          aria-label="Product Studio steps"
        >
          {STEPS.map((s, i) => {
            const here = s.key === at;
            const value = holds(s.key);
            return (
              <li key={s.key} className="flex shrink-0 items-center gap-1">
                {i > 0 && <span className="h-px w-2 bg-border" aria-hidden="true" />}
                <StepLink
                  projectId={projectId}
                  step={s.key}
                  title={s.key === "factory" ? "Where accepted stories get built" : ABOUT[s.key]}
                  aria-current={here ? "step" : undefined}
                  className={cn(
                    "flex h-6 items-center gap-1.5 rounded-[5px] px-1.5 text-xs whitespace-nowrap transition-colors hover:bg-accent hover:text-foreground",
                    here ? "bg-accent font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  <StepMark n={i + 1} state={state(s.key)} />
                  {s.label}
                  {value && (
                    <span
                      className={cn(
                        "text-2xs font-normal",
                        s.key === "backlog" && fresh ? "text-status-done" : "text-muted-foreground",
                      )}
                    >
                      {value}
                    </span>
                  )}
                </StepLink>
              </li>
            );
          })}
        </ol>
        {next && (
          <StepLink
            projectId={projectId}
            step={next.key}
            className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Next: {next.label} <ArrowRight className="size-3" />
          </StepLink>
        )}
      </div>
      <div className="shrink-0 space-y-1.5 border-b border-border px-5 py-3">
        <p className="text-xs" data-testid="studio-about">
          {ABOUT[page]}
        </p>
        {children}
      </div>
    </>
  );
}
