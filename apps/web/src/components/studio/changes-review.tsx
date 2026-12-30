import type { StudioChange, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CheckCheck, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { lastGapRun } from "@/lib/gap-run";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import { gistOf } from "./debate-view";
import { editable } from "./review-actions";
import { type DetailMode, ReviewDetail } from "./review-detail";
import { TierSection, useDecideMany } from "./review-list";
import { mapPoints, sided } from "./review-model";
import { buildTiers, changesOf, type ReviewItem, type Tier } from "./review-tiers";
import { useAcceptedToast } from "./review-toast";
import { waitingWords } from "./studio-steps";
import { DEBATER_LABEL, usageText } from "./synth-bits";
import { SynthSteps } from "./synth-steps";

/**
 * The Decisions page: the gaps a synthesis found. Questions come first, then the few most valuable
 * gaps, then the rest by area, folded. The selected line opens in the pane beside, or over the
 * list on a phone. J and K move, A accepts, R rejects, and deciding moves on to the next line
 * still waiting. Nothing on the map changes until a change is accepted.
 */

/** The changes under review: those of every synthesis with changes waiting, else the latest. */
function inReview(view: StudioView): StudioChange[] {
  const { changes } = view.doc;
  const runs = new Set(changes.filter((c) => c.status === "pending").map((c) => c.runId));
  if (runs.size === 0) {
    const latest = view.doc.scans.find((s) => changes.some((c) => c.runId === s.id));
    if (latest) runs.add(latest.id);
  }
  return changes.filter((c) => runs.has(c.runId));
}

export function ChangesReview({
  projectId,
  view,
  start,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  /** The change to open at, from a link to it. */
  start?: string;
  onShowDebate: (change: StudioChange) => void;
}) {
  const all = inReview(view);
  const waiting = all.filter((c) => c.status === "pending");
  const [showDecided, setShowDecided] = useState(false);
  const [how, setHow] = useState(false);
  const tiers = buildTiers(view, showDecided ? all : waiting);
  const [opened, setOpened] = useState<Partial<Record<Tier, boolean>>>({});
  // The questions and the leading gaps are open; the rest opens when nothing leads.
  const firstWaiting = tiers.find((t) => t.waiting > 0)?.tier ?? "needs";
  const isOpen = (t: Tier) => opened[t] ?? (t !== "routine" || t === firstWaiting);
  const order = tiers.filter((t) => isOpen(t.tier)).flatMap((t) => t.order);
  const everything = tiers.flatMap((t) => t.order);
  const [selectedId, setSelectedIdRaw] = useState<string | null>(start ?? null);
  const [mode, setMode] = useState<DetailMode>("view");
  const setSelectedId = (id: string | null) => {
    setSelectedIdRaw(id);
    setMode("view");
  };
  const selected: ReviewItem | null =
    everything.find((i) => i.id === selectedId) ?? order[0] ?? null;

  // On a phone the pane covers the list, so it opens only when a line is picked.
  const { phone } = useViewport();
  const shown = phone ? (everything.find((i) => i.id === selectedId) ?? null) : selected;

  const decideOneAction = useStudioAction(
    projectId,
    (c, id, req: { id: string; decision: "accept" | "reject"; pick: string | null }) =>
      c.studio.decideChanges(id, { ids: [req.id], decision: req.decision, pick: req.pick }),
  );
  const decideMany = useDecideMany(projectId);
  const accepted = useAcceptedToast(projectId);
  const busy = decideOneAction.isPending || decideMany.isPending;

  /** The next line still waiting after this one; opens the next tier when this one is done. */
  const nextAfter = (id: string): ReviewItem | null => {
    const at = everything.findIndex((i) => i.id === id);
    const later = everything.slice(at + 1).find((i) => changesOf(i).some(isWaitingOther(id)));
    return (
      later ?? everything.slice(0, at).find((i) => changesOf(i).some(isWaitingOther(id))) ?? null
    );
  };
  const select = (item: ReviewItem | null) => {
    if (!item) return;
    const tier = tiers.find((t) => t.order.some((i) => i.id === item.id))?.tier;
    if (tier && !isOpen(tier)) setOpened((o) => ({ ...o, [tier]: true }));
    setSelectedId(item.id);
    requestAnimationFrame(() =>
      document.querySelector(`[data-change-id="${item.id}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };
  const decide = (item: ReviewItem, decision: "accept" | "reject", pick?: string) => {
    if (busy) return;
    const open = changesOf(item).filter((c) => c.status === "pending");
    if (open.length === 0) return;
    const first = open[0] as StudioChange;
    if (item.type === "change") {
      // Accepting a question takes the recommended answer; without one, an option is chosen.
      const answer = pick ?? first.positions.find((p) => p.recommended)?.says;
      if (decision === "accept" && sided(first) && !answer) return;
      decideOneAction.mutate(
        { id: first.id, decision, pick: answer ?? null },
        { onSuccess: () => decision === "accept" && !sided(first) && accepted([first]) },
      );
    } else {
      decideMany.mutate({ changes: open, decision });
    }
    select(nextAfter(item.id));
  };
  const move = (step: 1 | -1) => {
    const at = order.findIndex((i) => i.id === selected?.id);
    select(order[Math.min(order.length - 1, Math.max(0, at + step))] ?? null);
  };

  // Keyboard: J/K or the arrows move, A accepts, R rejects. Not while typing or in a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof Element &&
        t.closest(
          "input, textarea, select, [contenteditable=true], [role=dialog], [role=alertdialog]",
        )
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "j" || k === "arrowdown") move(1);
      else if (k === "k" || k === "arrowup") move(-1);
      else if (k === "a" && selected) decide(selected, "accept");
      else if (k === "r" && selected) decide(selected, "reject");
      else if ((k === "e" || k === "c") && selected?.type === "change" && editable(selected.change))
        setMode(k === "e" ? "edit" : "ask");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (all.length === 0) {
    const finding = view.doc.scans.some((s) => s.status === "running");
    return (
      <div className="flex flex-1 items-center justify-center p-8" data-testid="studio-changes">
        <div className="max-w-sm space-y-1 text-center">
          <p className="text-sm font-medium">
            {finding
              ? "The gaps are being worked out"
              : lastGapRun(view.doc)
                ? "Nothing to decide"
                : "Nothing to decide yet"}
          </p>
          <p className="text-xs text-muted-foreground">
            {finding
              ? "They come here for your yes or no when the analysis is done."
              : lastGapRun(view.doc)
                ? "The gaps found by the gap analysis wait here for your yes or no."
                : "Gap analysis comes first: it compares the vision with the new app and the old app, and lists the gaps here."}{" "}
            Nothing becomes work until you accept it.
          </p>
          {!finding && !lastGapRun(view.doc) && (
            <Link
              to="/projects/$projectId/studio"
              params={{ projectId: view.doc.projectId }}
              search={{ page: "synthesize" }}
              className="inline-block pt-2 text-xs text-primary hover:underline"
            >
              Go to Gap analysis
            </Link>
          )}
        </div>
      </div>
    );
  }

  const decided = all.length - waiting.length;
  const runs = view.doc.scans.filter((s) => all.some((c) => c.runId === s.id));
  const run = runs[0];
  const agreedLine =
    run?.debate.find((t) => t.step === "agree" && !t.capabilityId && t.status === "done")?.line ??
    "";
  const agreed = agreedLine ? gistOf(agreedLine) : "";
  const raised = run ? mapPoints(view.doc, run.id) : [];
  const leftOut = runs.flatMap((r) => r.leftOut);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="studio-changes">
      <div className="shrink-0 space-y-1.5 border-b border-border px-5 py-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="shrink-0 text-xs">
            {waiting.length > 0 ? (
              <span className="font-medium tabular-nums">{waitingWords(view.doc)} to decide</span>
            ) : (
              <span className="font-medium">All {all.length} decided</span>
            )}
          </p>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3 text-2xs text-muted-foreground">
            <button
              type="button"
              className="inline-flex items-center gap-1 whitespace-nowrap hover:text-foreground"
              aria-expanded={how}
              onClick={() => setHow(!how)}
            >
              <ChevronRight className={cn("size-3 transition-transform", how && "rotate-90")} />
              How this was decided
            </button>
            {decided > 0 && (
              <button
                type="button"
                className="hover:text-foreground"
                aria-pressed={showDecided}
                onClick={() => setShowDecided(!showDecided)}
              >
                {showDecided ? "Hide decided" : `Show ${decided} decided`}
              </button>
            )}
          </div>
          <div
            className="hidden h-1 w-32 shrink-0 sm:block overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Decided"
            aria-valuemin={0}
            aria-valuemax={all.length}
            aria-valuenow={decided}
          >
            <div
              className="h-full rounded-full bg-status-done transition-[width]"
              style={{ width: `${(decided / all.length) * 100}%` }}
            />
          </div>
          <span className="hidden shrink-0 text-2xs text-muted-foreground tabular-nums sm:inline">
            {decided} of {all.length} decided
          </span>
        </div>
        {how && (
          <div className="space-y-2 pt-0.5 pl-4 text-xs leading-relaxed" data-testid="studio-how">
            {run && (
              <div className="max-w-xl" title={usageText(run.usage)}>
                <SynthSteps view={view} run={run} />
              </div>
            )}
            {agreed && <p>{agreed}</p>}
            {run?.users &&
              (run.users.length > 0 ? (
                <p>
                  <span className="text-muted-foreground">They judged for </span>
                  {run.users.join(", ")}
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Your vision, sources and code don't name the product's users, so the panel judged
                  for them in general. Name them in the vision to sharpen the next comparison.
                </p>
              ))}
            {raised.length > 0 && (
              <div className="space-y-1">
                <p className="text-2xs text-muted-foreground">Raised about the map as a whole</p>
                <ul className="space-y-1">
                  {raised.map((r) => (
                    <li key={`${r.who}${r.line.slice(0, 24)}`}>
                      <span className="font-medium">{DEBATER_LABEL[r.who]}:</span>{" "}
                      <span className="text-muted-foreground">{r.line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {leftOut.length > 0 && (
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-1 text-2xs text-muted-foreground hover:text-foreground">
                  <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
                  {leftOut.length} left out as not worth doing now
                </summary>
                <ul className="space-y-0.5 pt-1 pl-4 text-2xs text-muted-foreground">
                  {leftOut.slice(0, 100).map((l) => (
                    <li key={`${l.title}${l.why}`}>
                      {l.title} <span className="opacity-70">({l.why})</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
            {waiting.length === 0 && (
              <div className="flex items-center gap-3 border-b border-border bg-status-done/5 px-5 py-3">
                <CheckCheck className="size-4 shrink-0 text-status-done" />
                <p className="min-w-0 flex-1 text-xs">
                  <span className="font-medium">All {all.length} decided.</span>{" "}
                  <span className="text-muted-foreground">
                    What you accepted is ready to send to be built.
                  </span>
                </p>
                <Link
                  to="/projects/$projectId/studio"
                  params={{ projectId }}
                  search={{ page: "backlog" }}
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  Next: Backlog <ArrowRight className="size-3.5" />
                </Link>
              </div>
            )}
            <div className="space-y-3 p-3">
              {tiers
                .filter((t) => t.total > 0)
                .map((t) => (
                  <TierSection
                    key={t.tier}
                    projectId={projectId}
                    view={view}
                    tier={t}
                    open={isOpen(t.tier)}
                    onToggle={() => setOpened((o) => ({ ...o, [t.tier]: !isOpen(t.tier) }))}
                    selectedId={selected?.id ?? null}
                    onSelect={setSelectedId}
                  />
                ))}
            </div>
          </div>
          <p className="hidden h-8 shrink-0 items-center gap-3.5 overflow-hidden border-t border-border px-5 text-2xs whitespace-nowrap text-muted-foreground md:flex">
            {(
              [
                [["J", "K"], "move"],
                [["A"], "accept"],
                [["R"], "reject"],
                [["E"], "edit"],
                [["C"], "ask"],
              ] as const
            ).map(([keys, what]) => (
              <span key={what} className="inline-flex shrink-0 items-center gap-1">
                {keys.map((k) => (
                  <Key key={k}>{k}</Key>
                ))}
                <span>{what}</span>
              </span>
            ))}
          </p>
        </div>
        {shown && (
          <ReviewDetail
            projectId={projectId}
            view={view}
            item={shown}
            onClose={phone ? () => setSelectedId(null) : undefined}
            busy={busy}
            mode={mode}
            onMode={setMode}
            onDecide={(decision, pick) => decide(shown, decision, pick)}
            onShowDebate={onShowDebate}
          />
        )}
      </div>
    </div>
  );
}

/** A change still waiting that isn't one the line being decided holds. */
const isWaitingOther = (id: string) => (c: StudioChange) =>
  c.status === "pending" && c.id !== id && !id.includes(c.id);

function Key({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] border border-border bg-muted/50 px-1 font-sans text-3xs">
      {children}
    </kbd>
  );
}
