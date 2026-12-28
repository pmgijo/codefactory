import type { StudioChange, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CheckCheck, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { ReviewDetail } from "./review-detail";
import { buildList, ReviewList } from "./review-list";
import { type ChangeKind, disputed, kindOf, mapPoints, sided } from "./review-model";
import { time } from "./source-rows";
import { DEBATER_LABEL, usageText } from "./synth-bits";

/**
 * The Review page: everything a synthesis proposes to the map, waiting on the person. A list on
 * the left (changes to pick a side on first, then by feature and capability), the selected change
 * in a pane on the right, a count of what's decided and filters on top. J and K move, A accepts,
 * R rejects, and deciding moves on to the next change still waiting. Nothing on the map changes
 * until a change is accepted.
 */

type Filter = "waiting" | ChangeKind | "split" | "all";

const FILTERS: { key: Filter; label: string; title: string }[] = [
  {
    key: "waiting",
    label: "Waiting",
    title: "Every change you haven't accepted or rejected yet.",
  },
  {
    key: "decide",
    label: "Pick a side",
    title:
      "Two sources, or two specialists, say different things. Nothing changes until you choose which one to go with.",
  },
  { key: "new", label: "New", title: "Adds a capability, epic or story to the map." },
  {
    key: "changed",
    label: "Changed",
    title: "Changes something already on the map: its status, name, description or gap.",
  },
  {
    key: "retire",
    label: "Retire",
    title: "Folds capabilities that describe the same thing into one.",
  },
  {
    key: "split",
    label: "Specialists disagree",
    title:
      "The specialists who reviewed this change (customer experience, policy and risk, codebase, users) didn't all agree. Worth reading their views before you decide.",
  },
  { key: "all", label: "All", title: "Everything from this synthesis, decided or not." },
];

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

function matches(view: StudioView, c: StudioChange, f: Filter): boolean {
  if (f === "all") return true;
  if (c.status !== "pending") return false;
  if (f === "waiting") return true;
  if (f === "split") return disputed(view.doc, c);
  return kindOf(c) === f;
}

export function ChangesReview({
  projectId,
  view,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  onShowDebate: (change: StudioChange) => void;
}) {
  const all = inReview(view);
  const waiting = all.filter((c) => c.status === "pending");
  const [filter, setFilter] = useState<Filter>("waiting");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const model = buildList(
    view,
    all.filter((c) => matches(view, c, filter)),
  );
  const selected = all.find((c) => c.id === selectedId) ?? model.order[0] ?? null;

  const decide = useStudioAction(
    projectId,
    (c, id, req: { id: string; decision: "accept" | "reject"; pick: string | null }) =>
      c.studio.decideChanges(id, { ids: [req.id], decision: req.decision, pick: req.pick }),
  );
  /** The next change still waiting after this one, in the order shown. */
  const nextAfter = (id: string) => {
    const at = model.order.findIndex((c) => c.id === id);
    const rest = [...model.order.slice(at + 1), ...model.order.slice(0, Math.max(at, 0))];
    return rest.find((c) => c.status === "pending" && c.id !== id) ?? null;
  };
  const decideOne = (change: StudioChange, decision: "accept" | "reject", pick?: string) => {
    if (decide.isPending || change.status !== "pending") return;
    if (decision === "accept" && sided(change) && !pick) return;
    decide.mutate({ id: change.id, decision, pick: pick ?? null });
    const next = nextAfter(change.id);
    if (next) setSelectedId(next.id);
  };
  const move = (step: 1 | -1) => {
    const at = model.order.findIndex((c) => c.id === selected?.id);
    const id = model.order[Math.min(model.order.length - 1, Math.max(0, at + step))]?.id;
    if (!id) return;
    setSelectedId(id);
    document.querySelector(`[data-change-id="${id}"]`)?.scrollIntoView({ block: "nearest" });
  };

  // Keyboard: J/K or the arrows move, A accepts, R rejects. Not while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof Element &&
        t.closest("input, textarea, select, [contenteditable=true], [role=dialog]")
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "j" || k === "arrowdown") move(1);
      else if (k === "k" || k === "arrowup") move(-1);
      else if (k === "a" && selected) decideOne(selected, "accept");
      else if (k === "r" && selected) decideOne(selected, "reject");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (all.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-8" data-testid="studio-changes">
        <div className="max-w-sm space-y-1 text-center">
          <p className="text-sm font-medium">Nothing to review</p>
          <p className="text-xs text-muted-foreground">
            When a synthesis finds something new in your findings, each change it proposes waits
            here for you to accept or reject. Nothing on the map changes until you do.
          </p>
        </div>
      </div>
    );
  }

  const decided = all.length - waiting.length;
  const runs = view.doc.scans.filter((s) => all.some((c) => c.runId === s.id));
  const agreed =
    runs[0]?.debate.find((t) => t.step === "agree" && !t.capabilityId && t.status === "done")
      ?.line ?? "";
  const raised = runs[0] ? mapPoints(view.doc, runs[0].id) : [];
  const count = (f: Filter) => all.filter((c) => matches(view, c, f)).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="studio-changes">
      <div className="shrink-0 space-y-2 border-b border-border px-5 py-2.5">
        <div className="flex items-center gap-3">
          <p className="shrink-0 text-xs">
            <span className="font-medium tabular-nums">
              {decided} of {all.length} decided
            </span>
            {runs[0] && (
              <span
                className="ml-2 text-2xs text-muted-foreground"
                title={usageText(runs[0].usage)}
              >
                from the synthesis on {time(runs[0].startedAt)}
              </span>
            )}
          </p>
          <div
            className="h-1 min-w-24 flex-1 overflow-hidden rounded-full bg-muted"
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
        </div>
        <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Filter">
          {FILTERS.filter((f) => f.key === "waiting" || f.key === "all" || count(f.key) > 0).map(
            (f) => (
              <button
                key={f.key}
                type="button"
                title={f.title}
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cn(
                  "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-2xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  filter === f.key
                    ? "border-foreground/20 bg-foreground/[0.07] font-medium text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {f.label}
                <span className="tabular-nums opacity-70">{count(f.key)}</span>
              </button>
            ),
          )}
        </div>
        <p className="text-2xs text-muted-foreground" data-testid="studio-filter-help">
          {FILTERS.find((f) => f.key === filter)?.title}
        </p>
        {(agreed || raised.length > 0 || runs[0]?.users) && (
          <details className="group text-xs">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-2xs text-muted-foreground hover:text-foreground">
              <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
              What the panel agreed for this synthesis
            </summary>
            <div className="space-y-2 pt-1.5 pl-4.5 leading-relaxed">
              {agreed && <p>{agreed}</p>}
              {runs[0]?.users &&
                (runs[0].users.length > 0 ? (
                  <p>
                    <span className="text-muted-foreground">The panel judged for </span>
                    {runs[0].users.join(", ")}
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    Your vision, sources and code don't name the product's users, so the panel
                    judged for them in general. Name them in Vision to sharpen the next synthesis.
                  </p>
                ))}
              {raised.length > 0 && (
                <div className="space-y-1">
                  <p className="text-2xs text-muted-foreground">
                    What the specialists raised about the map as a whole
                  </p>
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
            </div>
          </details>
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
                    Accepted changes are on the map, and their stories wait in the backlog.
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
            {model.order.length > 0 ? (
              <ReviewList
                projectId={projectId}
                view={view}
                model={model}
                selectedId={selected?.id ?? null}
                onSelect={setSelectedId}
              />
            ) : (
              <p className="px-5 py-6 text-xs text-muted-foreground">
                {waiting.length === 0 ? "Nothing waiting." : "Nothing matches this filter."}{" "}
                <button
                  type="button"
                  className="text-foreground underline-offset-2 hover:underline"
                  onClick={() => setFilter("all")}
                >
                  Show all {all.length}
                </button>
              </p>
            )}
          </div>
          <p className="flex h-8 shrink-0 items-center gap-3 border-t border-border px-5 text-2xs text-muted-foreground">
            <span>
              <Key>J</Key> <Key>K</Key> move
            </span>
            <span>
              <Key>A</Key> accept
            </span>
            <span>
              <Key>R</Key> reject
            </span>
            <span className="ml-auto truncate">Deciding moves on to the next change waiting</span>
          </p>
        </div>
        {selected && (
          <ReviewDetail
            view={view}
            change={selected}
            busy={decide.isPending}
            onDecide={(decision, pick) => decideOne(selected, decision, pick)}
            onShowDebate={onShowDebate}
          />
        )}
      </div>
    </div>
  );
}

function Key({ children }: { children: string }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] border border-border bg-muted/50 px-1 font-sans text-3xs">
      {children}
    </kbd>
  );
}
