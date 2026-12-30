import type { StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { gapStale, lastGapRun, runAllEstimate } from "@/lib/gap-run";
import { isLarge, parityFirst } from "./area-rows";
import { time } from "./source-rows";
import { waitingWords } from "./studio-steps";

/**
 * The one thing to do next on the Gap analysis page, from where things stand, with one sentence
 * on why. The columns under it explain the flow; this says where to start.
 */

type Next = { title: string; why: string; to?: { page: "current" | "review"; label: string } };

/** A large old app, by what was read: Run all would take long, so areas lead. */
export function bigOldApp(view: StudioView): boolean {
  return view.legacy.inventory.reduce((n, m) => n + m.features.length, 0) > 1_500;
}

export function gapNext(view: StudioView): Next | null {
  const { doc } = view;
  if (doc.scans.some((s) => s.status === "running")) return null;
  const legacy = view.legacy.sourceId !== null;
  const reading = doc.legacyScans.filter((s) => s.status === "scanning");
  if (reading.length > 0)
    return {
      title: "Let the old app finish reading",
      why: `${reading.length} ${reading.length === 1 ? "part is" : "parts are"} still being read on Current apps. Gap analysis compares the new app against it, so it's best run after.`,
      to: { page: "current", label: "See the read" },
    };
  const first = parityFirst(view, true);
  if (legacy && first)
    return {
      title: first.replace(/:.*/, ""),
      why: `${first.replace(/^[^:]*: /, "")} Gap analysis compares against Parity, so it waits until Parity is done.`,
      to: { page: "current", label: "Go to Parity" },
    };
  const waiting = waitingWords(doc);
  const stale = gapStale(view);
  const last = lastGapRun(doc);
  if (waiting && !stale)
    return {
      title: `Decide on ${waiting}`,
      why: last
        ? `They came from the gap analysis on ${time(last)}. Nothing becomes work until you accept it.`
        : "They came from an earlier gap analysis. Nothing becomes work until you accept it.",
      to: { page: "review", label: "Open Decisions" },
    };
  const large = isLarge(view) || bigOldApp(view);
  const checked = doc.areaWork.some((w) => w.status === "done");
  if (stale)
    return {
      title: large ? "Check the areas that changed" : "Update the gap analysis",
      why: `The apps or the vision changed since the gap analysis on ${time(stale.at)}. ${large ? "Run one area at a time below, or Run all" : "Run all, or one area at a time below"}.`,
    };
  if (large && !checked && !last)
    return {
      title: "Start with one area",
      why: `Run all on an app this size would take ${runAllEstimate(view)}. One area is much quicker and shows how it works: pick one below and press Run this area.`,
    };
  if (!last)
    return {
      title: "Run all, or one area at a time",
      why: `Run all compares the whole product and takes ${runAllEstimate(view)}.`,
    };
  return null;
}

export function GapNext({ projectId, view }: { projectId: string; view: StudioView }) {
  const next = gapNext(view);
  if (!next) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3"
      data-testid="studio-gap-next"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{next.title}</p>
        <p className="text-xs text-muted-foreground">{next.why}</p>
      </div>
      {next.to && (
        <Button size="sm" variant="outline" asChild>
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: next.to.page }}
          >
            {next.to.label}
            <ArrowRight />
          </Link>
        </Button>
      )}
    </div>
  );
}
