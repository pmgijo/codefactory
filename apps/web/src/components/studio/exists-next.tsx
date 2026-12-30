import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { readiness } from "./parity-tab";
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
  const compared = view.doc.parity.some((p) => p.status === "done") && !comparing;
  const steps: { key: Key; label: string; done: boolean }[] = [
    { key: "tags", label: "Check tags", done: tags === 0 },
    { key: "home", label: "Place old features", done: home === 0 },
    { key: "compare", label: "Compare", done: compared },
    { key: "gap", label: "Gap analysis", done: false },
  ];
  return { steps, tags, home, comparing, now: steps.find((s) => !s.done)?.key ?? "gap" };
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
  const compare = useStudioCommand(projectId, (c, id) => c.studio.runParity(id));
  const ready = readiness(view);
  if (!ready.all) return null;
  const { steps, tags, home, comparing, now } = existsSteps(view);
  const n = (k: number) => k.toLocaleString();
  const at = {
    tags: {
      title: `Check ${n(tags)} ${tags === 1 ? "tag" : "tags"} the agents weren't sure of`,
      why: "Which product and journey a feature belongs to decides whether it's in your focus.",
      button: (
        <Button size="sm" onClick={onTags}>
          Check tags <ArrowRight />
        </Button>
      ),
    },
    home: {
      title: `Place ${n(home)} old ${home === 1 ? "feature" : "features"} matching couldn't`,
      why: "Settle a whole module at once in Parity: confirm its best guesses, or mark it not applicable.",
      button: (
        <Button size="sm" onClick={onParity}>
          Place them <ArrowRight />
        </Button>
      ),
    },
    compare: {
      title: comparing
        ? "Comparing the old app with the new one"
        : "Compare the old app with the new one",
      why: "Checks each matched capability's business rules in both apps. You can leave this page.",
      button: (
        <Button
          size="sm"
          disabled={comparing || compare.isPending}
          onClick={() => {
            onParity();
            compare.mutate();
          }}
        >
          {comparing ? <Loader2 className="animate-spin" /> : null}
          {comparing ? "Comparing…" : "Compare"}
        </Button>
      ),
    },
    gap: {
      title: "Run the gap analysis",
      why: "What exists is ready: the gap analysis finds what's missing against your vision.",
      button: (
        <Button asChild size="sm">
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: "synthesize" }}
          >
            Go to gap analysis <ArrowRight />
          </Link>
        </Button>
      ),
    },
  }[now];
  return (
    <div
      className="mx-5 mt-2 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5"
      data-testid="studio-exists-next"
    >
      <div className="min-w-0 flex-1">
        <p className="text-2xs font-medium tracking-wide text-primary uppercase">Next step</p>
        <p className="text-sm font-medium">{at.title}</p>
        <p className="text-xs text-muted-foreground">{at.why}</p>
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
      {at.button}
    </div>
  );
}
