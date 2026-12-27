import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StudioPageKey } from "./studio-nav";

type Step = "vision" | "sources" | "scan" | "backlog" | "factory";

const STEPS: { key: Step; label: string; page: StudioPageKey }[] = [
  { key: "vision", label: "Vision", page: "vision" },
  { key: "sources", label: "Sources", page: "sources" },
  { key: "scan", label: "Scan", page: "scans" },
  { key: "backlog", label: "Review", page: "backlog" },
  { key: "factory", label: "Factory", page: "backlog" },
];

/** What each page is for and what to do there, in one line. */
const NOW: Record<StudioPageKey, string> = {
  vision:
    "Start here: say what the product is for. Its goals and quality bar steer every scan and go on every story.",
  sources:
    "Add what the scan should read beside the code: policies, SOPs, docs, meetings, the legacy app. Then press Run scan.",
  scans: "Each scan read the vision, your sources and the code, and proposed the backlog.",
  backlog:
    "What the scans found, built or not. Open a capability, accept the stories worth building, then hand them to the factory.",
  settings: "How Product Studio is switched on and where its work goes.",
};

/** Which steps are done, from what the studio holds. */
function done(view: StudioView): Record<Step, boolean> {
  const stories = view.doc.domains.flatMap((d) =>
    d.capabilities.flatMap((c) => c.epics.flatMap((e) => e.stories)),
  );
  return {
    vision: view.vision.goals.length > 0,
    sources: view.doc.sources.length > 0,
    scan: view.doc.scans.some((s) => s.status === "done"),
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
 * The studio's path, under each page's header: Vision, Sources, Scan, Review, Factory, each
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
  const here = (s: (typeof STEPS)[number]) =>
    s.page === page && (s.key !== "factory" || page !== "backlog");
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
