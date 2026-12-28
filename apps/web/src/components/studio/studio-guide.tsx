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

/** The step after the page you're on, in the path's order. */
function stepAfter(page: StudioPageKey): (typeof STEPS)[number] | null {
  const at = STEPS.findIndex(
    (s) => s.page === page || (page === "evidence" && s.key === "sources"),
  );
  if (at < 0) return null;
  // Review changes lives on the Synthesize page, so its next is the backlog.
  const next = STEPS.slice(at + 1).find((s) => s.page !== page);
  return next && next.key !== "factory" ? next : null;
}

/**
 * The studio's path, one compact row under each page's header: Current state, Vision, Sources,
 * Synthesize, Review changes, Backlog, Factory. Each step is numbered, ticked once done, and says
 * what it holds; hovering it says what it's for. The page you're on is marked, and one Next link
 * on the right goes to the step after it.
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
  const inputs = Object.fromEntries(synthInputs(view).map((i) => [i.page, i]));
  const pending = pendingChanges(view.doc).length;
  const lastRun = view.doc.scans.find((s) => s.status === "done")?.finishedAt;
  const extra = (s: (typeof STEPS)[number]): string | null => {
    if (s.key === "review") return pending ? `${pending} to review` : null;
    if (s.key === "synthesize") {
      if (view.doc.scans[0]?.status === "running") return "running";
      return lastRun
        ? new Date(lastRun).toLocaleDateString(undefined, { day: "numeric", month: "short" })
        : "not run";
    }
    return inputs[s.page]?.value ?? null;
  };
  const here = (s: (typeof STEPS)[number]) =>
    (s.page === page || (page === "evidence" && s.key === "sources")) &&
    s.key !== "factory" &&
    s.key !== "review";
  const next = stepAfter(page);
  return (
    <div
      className="flex h-10 shrink-0 items-center gap-4 border-b border-border px-5"
      data-testid="studio-guide"
    >
      <ol
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scroll-thin"
        aria-label="Product Studio steps"
      >
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex shrink-0 items-center gap-1">
            {i > 0 && <span className="h-px w-2.5 bg-border" aria-hidden="true" />}
            <Link
              to="/projects/$projectId/studio"
              params={{ projectId }}
              search={{ page: s.page }}
              title={inputs[s.page]?.gives ?? NOW[s.page]}
              aria-current={here(s) ? "step" : undefined}
              className={cn(
                "flex h-6 items-center gap-1.5 rounded-full border px-2 text-2xs whitespace-nowrap transition-colors hover:bg-accent",
                here(s)
                  ? "border-primary/60 bg-accent text-foreground"
                  : "border-border text-muted-foreground",
              )}
            >
              {d[s.key] ? (
                <Check className="size-3 text-status-done" />
              ) : (
                <span className="w-3 text-center tabular-nums">{i + 1}</span>
              )}
              {s.label}
              {extra(s) && <span className="text-muted-foreground">· {extra(s)}</span>}
            </Link>
          </li>
        ))}
      </ol>
      {next && (
        <Link
          to="/projects/$projectId/studio"
          params={{ projectId }}
          search={{ page: next.page }}
          className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Next: {next.label} <ArrowRight className="size-3" />
        </Link>
      )}
    </div>
  );
}
