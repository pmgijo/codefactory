import type { StudioChange, StudioView } from "@codefactory/contracts";
import { ChevronRight, GitMerge, Layers, Loader2, PencilLine, Plus, Scale } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { DecideActions, DecideButton } from "./decide-buttons";
import { type ChangeKind, kindOf, pathOf, plainTitle, sided } from "./review-model";
import { changesOf, type ReviewItem, type ReviewTier, TIERS } from "./review-tiers";
import { useAcceptedToast } from "./review-toast";

/**
 * The Review list, in three tiers that fold: Needs you (open), Quick check and Routine. Inside a
 * tier, changes sit under their feature and capability; routine edits of one kind are one line
 * per feature. Selecting a line opens it in the pane beside.
 */

export function KindIcon({ kind, className }: { kind: ChangeKind; className?: string }) {
  const Icon = { new: Plus, changed: PencilLine, retire: GitMerge, decide: Scale }[kind];
  return (
    <Icon
      className={cn(
        "size-3.5 shrink-0",
        kind === "new"
          ? "text-status-done"
          : kind === "decide"
            ? "text-status-waiting"
            : "text-muted-foreground",
        className,
      )}
    />
  );
}

/** Accept or reject every change still waiting among these, in one go. */
export function useDecideMany(projectId: string) {
  const accepted = useAcceptedToast(projectId);
  const action = useStudioAction(
    projectId,
    (c, id, req: { changes: StudioChange[]; decision: "accept" | "reject" }) =>
      c.studio.decideChanges(id, {
        ids: open(req.changes).map((x) => x.id),
        decision: req.decision,
        pick: null,
      }),
  );
  return {
    isPending: action.isPending,
    mutate: (req: { changes: StudioChange[]; decision: "accept" | "reject" }) =>
      action.mutate(req, {
        onSuccess: () => req.decision === "accept" && accepted(open(req.changes)),
      }),
  };
}

const open = (changes: StudioChange[]) =>
  changes.filter((x) => x.status === "pending" && !sided(x));

function Bulk({ projectId, changes }: { projectId: string; changes: StudioChange[] }) {
  const open = changes.filter((c) => c.status === "pending" && !sided(c));
  const decide = useDecideMany(projectId);
  if (open.length === 0) return null;
  return (
    <DecideActions reveal>
      <DecideButton
        kind="reject"
        wide
        disabled={decide.isPending}
        onClick={() => decide.mutate({ changes: open, decision: "reject" })}
      >
        Reject all
      </DecideButton>
      <DecideButton
        kind="accept"
        wide
        disabled={decide.isPending}
        onClick={() => decide.mutate({ changes: open, decision: "accept" })}
      >
        Accept all
      </DecideButton>
    </DecideActions>
  );
}

function Row({
  view,
  item,
  selected,
  showPath,
  onSelect,
}: {
  view: StudioView;
  item: ReviewItem;
  selected: boolean;
  showPath?: boolean;
  onSelect: (id: string) => void;
}) {
  const changes = changesOf(item);
  const first = changes[0] as StudioChange;
  const done = changes.every((c) => c.status !== "pending");
  const path = pathOf(view.doc, first);
  return (
    <li>
      <button
        type="button"
        data-testid="studio-change"
        data-change-id={item.id}
        aria-current={selected || undefined}
        onClick={() => onSelect(item.id)}
        className={cn(
          "relative flex h-8 w-full items-center gap-2 pr-5 pl-12 text-left text-xs outline-none",
          "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-1 focus-visible:ring-ring/50 focus-visible:ring-inset",
          selected &&
            "bg-accent before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary hover:bg-accent",
        )}
      >
        {item.type === "bundle" ? (
          <Layers className="size-3.5 shrink-0 text-muted-foreground" />
        ) : first.rework?.status === "running" ? (
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-status-running"
            aria-label="Being reworked"
          />
        ) : (
          <KindIcon kind={kindOf(first)} />
        )}
        <span className={cn("min-w-0 truncate", done && "text-muted-foreground line-through")}>
          {item.type === "bundle" ? item.label : plainTitle(view.doc, first)}
        </span>
        {showPath && path.feature && (
          <span className="min-w-0 truncate text-2xs text-muted-foreground">
            in {[path.feature, path.capability].filter(Boolean).join(" › ")}
          </span>
        )}
        {done && (
          <span
            className={cn(
              "ml-auto shrink-0 text-2xs",
              first.status === "accepted" ? "text-status-done" : "text-muted-foreground",
            )}
          >
            {first.status === "accepted" ? "Accepted" : "Rejected"}
          </span>
        )}
      </button>
    </li>
  );
}

/** Accept every routine change waiting, after saying how many. */
function AcceptRoutine({ projectId, tier }: { projectId: string; tier: ReviewTier }) {
  const [asking, setAsking] = useState(false);
  const decide = useDecideMany(projectId);
  const changes = tier.order.flatMap(changesOf).filter((c) => c.status === "pending");
  if (changes.length === 0) return null;
  return (
    <>
      <DecideButton
        kind="accept"
        className="w-auto px-2"
        disabled={decide.isPending}
        onClick={() => setAsking(true)}
      >
        Accept all routine ({changes.length})
      </DecideButton>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Accept {changes.length} routine changes?</AlertDialogTitle>
            <AlertDialogDescription>
              They update descriptions and wording, and statuses the code confirms. No specialist
              objected to any of them. They go onto the map now; Needs you and Quick check stay as
              they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={() => decide.mutate({ changes, decision: "accept" })}>
              Accept {changes.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function TierSection({
  projectId,
  view,
  tier,
  open,
  onToggle,
  selectedId,
  onSelect,
}: {
  projectId: string;
  view: StudioView;
  tier: ReviewTier;
  open: boolean;
  onToggle: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const info = TIERS[tier.tier];
  const row = (item: ReviewItem, showPath = false) => (
    <Row
      key={item.id}
      view={view}
      item={item}
      selected={item.id === selectedId}
      showPath={showPath}
      onSelect={onSelect}
    />
  );
  return (
    <section className="border-b border-border" data-testid={`studio-tier-${tier.tier}`}>
      <div
        className={cn(
          "flex min-h-11 items-center gap-2 px-5 py-1.5",
          tier.tier === "needs" && tier.waiting > 0 && "bg-status-waiting/5",
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <span className="shrink-0 text-xs font-semibold">{info.label}</span>
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {tier.waiting === 0 ? "all decided" : `${tier.waiting} waiting`}
          </span>
          <span className="min-w-0 truncate text-2xs text-muted-foreground">{info.help}</span>
        </button>
        {tier.tier === "routine" && <AcceptRoutine projectId={projectId} tier={tier} />}
      </div>
      {open && (
        <>
          {tier.flat.length > 0 && <ul className="pb-1">{tier.flat.map((i) => row(i, true))}</ul>}
          {tier.features.map((f) => (
            <div key={f.name}>
              <div className="group/row flex h-8 items-center gap-2 pr-5 pl-8">
                <span className="min-w-0 truncate text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                  {f.name}
                </span>
                <div className="ml-auto">
                  <Bulk
                    projectId={projectId}
                    changes={f.groups.flatMap((g) => g.items.flatMap(changesOf))}
                  />
                </div>
              </div>
              {f.groups.map((g) => (
                <div key={g.key} data-testid="studio-change-group">
                  {g.name && (
                    <p className="flex h-7 items-center pr-5 pl-10 text-xs font-medium">{g.name}</p>
                  )}
                  <ul>{g.items.map((i) => row(i))}</ul>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
