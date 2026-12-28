import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { currentStateDone } from "@/lib/studio";
import { cn } from "@/lib/utils";
import type { StudioPageKey } from "./studio-nav";
import { pendingChanges } from "./synth-bits";
import { synthInputs } from "./synth-inputs";

type Step = "current" | "vision" | "sources" | "synthesize" | "review" | "backlog" | "factory";

const STEPS: { key: Step; label: string; page: StudioPageKey }[] = [
  { key: "current", label: "Current state", page: "current" },
  { key: "vision", label: "Vision", page: "vision" },
  { key: "sources", label: "Sources", page: "sources" },
  { key: "synthesize", label: "Synthesize", page: "synthesize" },
  { key: "review", label: "Review changes", page: "synthesize" },
  { key: "backlog", label: "Backlog", page: "backlog" },
  { key: "factory", label: "Factory", page: "backlog" },
];

/** What each page is for and what to do there, in one line. */
const NOW: Record<StudioPageKey, string> = {
  current:
    "Start here when the repository already has code: map what it does, once. Synthesis builds on it, and Refresh redoes only the parts whose code changed.",
  vision:
    "Say what the product is for. Its goals and quality bar steer every synthesis and go on every story.",
  sources:
    "Add policies, SOPs, docs, meetings or the legacy app. Each is read into evidence right away; the map only changes when you press Synthesize.",
  evidence:
    "Every claim read from your sources and the code, with where it came from and the capability it backs. Synthesize weighs all of it at once.",
  synthesize:
    "The specialist panel weighs all the evidence and the code, debates, and proposes one set of changes. Accept or reject each; you can see how they decided.",
  scans:
    "The specialist panel weighs all the evidence and the code, debates, and proposes one set of changes. Accept or reject each; you can see how they decided.",
  backlog:
    "The map the panel built and you accepted. Open a capability to see why it's there, break it down, accept the stories worth building, then hand them to the factory.",
  settings: "How Product Studio is switched on and where its work goes.",
};

/** Which steps are done, from what the studio holds. */
function done(view: StudioView): Record<Step, boolean> {
  const stories = view.doc.domains.flatMap((d) =>
    d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories)),
  );
  return {
    current: currentStateDone(view),
    vision: view.vision.goals.length > 0,
    sources: view.doc.sources.length > 0,
    synthesize: view.doc.scans.some((s) => s.status === "done"),
    review:
      view.doc.scans.some((s) => s.status === "done") &&
      !view.doc.changes.some((c) => c.status === "pending"),
    backlog: stories.some((s) => s.status !== "proposed"),
    factory: stories.some((s) => s.status === "handed"),
  };
}

/** The step to do next: the first that isn't done. */
function nextStep(view: StudioView): Step | null {
  const d = done(view);
  return STEPS.find((s) => !d[s.key])?.key ?? null;
}

/**
 * The studio's path, under each page's header: Current state, Vision, Sources, Synthesize, Review changes,
 * Backlog, Factory, each
 * ticked once done, the page you're on marked, a line on what to do here, and a link to the
 * next step that isn't done.
 */
export function StudioGuide({
  projectId,
  view,
  page,
}: {
  projectId: string;
  view: StudioView;
  page: StudioPageKey;
}) {
  const d = done(view);
  const next = nextStep(view);
  // What each input holds, on its chip, with what synthesis takes from it on hover.
  const inputs = Object.fromEntries(synthInputs(view).map((i) => [i.page, i]));
  const pending = pendingChanges(view.doc).length;
  const extra = (s: (typeof STEPS)[number]) =>
    s.key === "review"
      ? pending
        ? `${pending}`
        : null
      : s.key === "synthesize"
        ? null
        : (inputs[s.page]?.value ?? null);
  const here = (s: (typeof STEPS)[number]) =>
    (s.page === page || (page === "evidence" && s.key === "sources")) &&
    s.key !== "factory" &&
    s.key !== "review";
  const nextStepDef = STEPS.find((s) => s.key === next);
  const showNext = nextStepDef && !here(nextStepDef) && nextStepDef.key !== "factory";
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border px-5 py-2"
      data-testid="studio-guide"
    >
      <ol className="flex items-center gap-1" aria-label="Product Studio steps">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex items-center gap-1">
            {i > 0 && <span className="h-px w-3 bg-border" aria-hidden="true" />}
            <Link
              to="/projects/$projectId/studio"
              params={{ projectId }}
              search={{ page: s.page }}
              title={
                ["current", "vision", "sources"].includes(s.key) ? inputs[s.page]?.gives : undefined
              }
              aria-current={here(s) ? "step" : undefined}
              className={cn(
                "flex h-6 items-center gap-1.5 rounded-full border px-2 text-2xs transition-colors hover:bg-accent",
                here(s)
                  ? "border-primary/60 text-foreground"
                  : d[s.key]
                    ? "border-border text-muted-foreground"
                    : "border-dashed border-border text-muted-foreground",
              )}
            >
              {d[s.key] ? (
                <Check className="size-3 text-status-done" />
              ) : (
                <span className="tabular-nums">{i + 1}</span>
              )}
              {s.label}
              {extra(s) && <span className="text-muted-foreground">· {extra(s)}</span>}
            </Link>
          </li>
        ))}
      </ol>
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">{NOW[page]}</p>
      {showNext && nextStepDef && (
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: nextStepDef.page }}
          className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Next: {nextStepDef.label} <ArrowRight className="size-3" />
        </Link>
      )}
    </div>
  );
}
