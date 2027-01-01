import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { compareProgress, prepLine } from "./compare-status";
import { compareLeft, readiness } from "./parity-tab";
import { RetagButton } from "./retag-button";
import { scopeChecks } from "./scope-checks";
import { needsHome } from "./unmatched";

/**
 * What exists, step by step, once both apps are read: one line with the step to take now and its
 * one main button, the steps done ticked beside it. Every other button on the page stays quiet.
 */

type Key = "tags" | "home" | "compare" | "gap";

export function existsSteps(view: StudioView) {
  const tags = scopeChecks(view).reduce((n, g) => n + g.items.length, 0);
  const home = needsHome(view);
  const comparing = view.doc.parity.some((p) => p.status === "checking");
  // Done only once every capability that needs it is compared, not when the first one is.
  const left = compareLeft(view);
  const compared = left === 0 && !comparing;
  const steps: { key: Key; label: string; done: boolean }[] = [
    { key: "tags", label: "Check tags", done: tags === 0 || view.doc.tagGuessesKept !== null },
    { key: "home", label: "Place old features", done: home === 0 },
    { key: "compare", label: "Compare", done: compared },
    { key: "gap", label: "Plan", done: false },
  ];
  return { steps, tags, home, comparing, left, now: steps.find((s) => !s.done)?.key ?? "gap" };
}

export function ExistsNext({
  projectId,
  view,
  onTags,
  onParity,
}: {
  projectId: string;
  view: StudioView;
  onTags: () => void;
  onParity: () => void;
}) {
  const keep = useStudioCommand(projectId, (c, id) => c.studio.keepTagGuesses(id));
  const ready = readiness(view);
  if (!ready.all) return null;
  const { steps, tags, home, comparing, left, now } = existsSteps(view);
  const started = view.doc.parity.some((p) => p.status === "done");
  const matching = view.doc.legacyMatch?.status === "matching";
  const progress = compareProgress(view);
  const n = (k: number) => k.toLocaleString();
  const at = {
    tags: {
      title: `Check ${n(tags)} ${tags === 1 ? "tag" : "tags"} the agents weren't sure of`,
      why: "Which product and journey a feature belongs to decides whether it's in your focus. Tag again first to apply the rules learned from the evals; then settle the ones you're sure of, and where you'd only be guessing, keep the agents' guesses.",
      button: (
        <span className="flex flex-wrap gap-2">
          <RetagButton projectId={projectId} view={view} size="sm" />
          <Button
            size="sm"
            variant="outline"
            disabled={keep.isPending}
            title="Leaves every tag as the agents set it; you can still check some later"
            onClick={() => keep.mutate()}
          >
            Keep the agents' guesses
          </Button>
          <Button size="sm" onClick={onTags}>
            Check tags <ArrowRight />
          </Button>
        </span>
      ),
    },
    home: {
      title: `Place ${n(home)} old ${home === 1 ? "feature" : "features"} matching couldn't`,
      why: "Settle a whole module at once in Gap analysis: confirm its best guesses, or mark it not applicable.",
      button: (
        <Button size="sm" onClick={onParity}>
          Place them <ArrowRight />
        </Button>
      ),
    },
    compare: {
      title: comparing
        ? progress?.prep
          ? `Comparing the old app with the new one. ${prepLine(progress.prep)}`
          : `Comparing the old app with the new one: ${(progress?.done ?? 0).toLocaleString()} of ${(progress?.total ?? 0).toLocaleString()} in this run${progress?.before ? `, ${progress.before.toLocaleString()} compared before and kept` : ""}`
        : "Compare the old app with the new one",
      why: comparing
        ? "Checks each matched capability's business rules in both apps. You can leave this page."
        : started
          ? `${left.toLocaleString()} ${left === 1 ? "capability is" : "capabilities are"} left to compare. Continue on the Gap analysis page.`
          : "Checks each matched capability's business rules in both apps. Start it on the Gap analysis page.",
      // Compare starts on the Gap analysis page only, where its progress and map are.
      button: (
        <Button size="sm" variant={comparing ? "outline" : "default"} onClick={onParity}>
          {comparing ? "See progress" : "Go to Gap analysis"} <ArrowRight />
        </Button>
      ),
    },
    gap: {
      title: "Make the plan",
      why: "Gap analysis is done: the plan works out what's worth building to reach your vision.",
      button: (
        <Button asChild size="sm">
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: "synthesize" }}
          >
            Go to Plan <ArrowRight />
          </Link>
        </Button>
      ),
    },
  }[now];
  const shown = matching
    ? {
        title: "Matching the old app to the new one",
        why: `${view.doc.legacyMatch?.step ?? "Starting"}. The next steps wait until it finishes.`,
        button: (
          <Button size="sm" variant="outline" onClick={onParity}>
            See progress
          </Button>
        ),
      }
    : at;
  return (
    <div
      className="mx-5 mt-2 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5"
      data-testid="studio-exists-next"
    >
      <div className="min-w-0 flex-1">
        <p className="text-2xs font-medium tracking-wide text-primary uppercase">Next step</p>
        <p className="text-sm font-medium">{shown.title}</p>
        <p className="text-xs text-muted-foreground">{shown.why}</p>
      </div>
      <ol className="flex flex-wrap items-center gap-1.5 text-2xs" aria-label="Steps">
        {steps.map((s, i) => (
          <li
            key={s.key}
            aria-current={s.key === now ? "step" : undefined}
            className={cn(
              "flex items-center gap-1 rounded-full border px-2 py-0.5",
              s.key === now
                ? "border-primary/60 font-medium text-foreground"
                : s.done
                  ? "border-transparent text-status-done"
                  : "border-transparent text-muted-foreground",
            )}
          >
            {s.done ? <Check className="size-3" /> : <span className="tabular-nums">{i + 1}</span>}
            {s.label}
          </li>
        ))}
      </ol>
      {shown.button}
    </div>
  );
}
