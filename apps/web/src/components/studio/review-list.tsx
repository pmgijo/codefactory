import type { StudioChange, StudioView } from "@codefactory/contracts";
import {
  Bug,
  ChevronRight,
  CircleHelp,
  CornerDownRight,
  GitMerge,
  Layers,
  Loader2,
  PencilLine,
  Plus,
} from "lucide-react";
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
import { type ChangeKind, isFact, kindOf, pathOf, plainTitle, sided } from "./review-model";
import { changesOf, type ReviewItem, type ReviewTier, TIERS } from "./review-tiers";
import { useAcceptedToast } from "./review-toast";
import { type Tag, type Tone, tagOf } from "./review-words";

/**
 * The list to decide on, in three groups that fold: questions, the leading gaps, and the rest by
 * area, where edits of one kind are one line per feature. Selecting a line opens it in the pane beside.
 */

export function KindIcon({ kind, className }: { kind: ChangeKind; className?: string }) {
  const Icon = { new: Plus, changed: PencilLine, retire: GitMerge, decide: CircleHelp, bug: Bug }[
    kind
  ];
  return (
    <Icon
      className={cn(
        "size-3.5 shrink-0",
        kind === "new"
          ? "text-status-done"
          : kind === "decide"
            ? "text-status-waiting"
            : kind === "bug"
              ? "text-status-failed"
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

/** The one verb for taking the suggestion on several changes: Keep, Add, or both. */
export function verbAll(view: StudioView, changes: StudioChange[]): string {
  const keep = changes.filter((c) => isFact(view.doc, c)).length;
  if (keep === changes.length) return "Keep all";
  return keep === 0 ? "Add all" : "Keep and add all";
}

function Bulk({
  projectId,
  view,
  changes,
}: {
  projectId: string;
  view: StudioView;
  changes: StudioChange[];
}) {
  const open = changes.filter((c) => c.status === "pending" && !sided(c));
  const decide = useDecideMany(projectId);
  if (open.length === 0) return null;
  // Always shown, so a whole group can be turned down without hunting for it.
  return (
    <DecideActions>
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
        {verbAll(view, open)}
      </DecideButton>
    </DecideActions>
  );
}

const TONE: Record<Tone, string> = {
  done: "bg-status-done/10 text-status-done",
  waiting: "bg-status-waiting/10 text-status-waiting",
  failed: "bg-status-failed/10 text-status-failed",
  accent: "bg-primary/10 text-primary",
  muted: "bg-muted text-muted-foreground",
};

/** A small tag: how built a capability is, or how much a piece of work matters. */
export function TagPill({ tag }: { tag: Tag }) {
  return (
    <span
      className={cn(
        "inline-flex h-4.5 shrink-0 items-center rounded px-1.5 text-3xs font-medium whitespace-nowrap",
        TONE[tag.tone],
      )}
    >
      {tag.label}
    </span>
  );
}

function Row({
  view,
  item,
  selected,
  showPath,
  quiet,
  onSelect,
}: {
  view: StudioView;
  item: ReviewItem;
  selected: boolean;
  showPath?: boolean;
  /** In the list of the most valuable, how much each matters is already said. */
  quiet?: boolean;
  onSelect: (id: string) => void;
}) {
  const changes = changesOf(item);
  const first = changes[0] as StudioChange;
  const done = changes.every((c) => c.status !== "pending");
  const path = pathOf(view.doc, first);
  const under = item.type === "change" && item.under;
  const tag = item.type === "change" && !quiet ? tagOf(view.doc, first) : null;
  // Work shown apart from its capability names it; under it, it doesn't need to.
  const context =
    item.type !== "change" || under
      ? ""
      : showPath
        ? (first.op !== "add-capability" && path.capability) || path.feature
        : first.op === "add-epic" || first.op === "add-story"
          ? path.capability
          : "";
  return (
    <li>
      <button
        type="button"
        data-testid="studio-change"
        data-change-id={item.id}
        aria-current={selected || undefined}
        onClick={() => onSelect(item.id)}
        className={cn(
          "relative flex min-h-8 w-full items-start gap-2.5 py-1.5 pr-3 text-left text-xs leading-4.5 outline-none transition-colors [&>svg]:mt-0.5",
          under ? "pl-9" : "pl-4",
          "hover:bg-muted/40 focus-visible:bg-muted/50",
          selected &&
            "bg-muted/70 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-foreground/70 hover:bg-muted/70",
        )}
      >
        {under ? (
          <CornerDownRight className="size-3.5 shrink-0 text-muted-foreground/60" />
        ) : item.type === "bundle" ? (
          <Layers className="size-3.5 shrink-0 text-muted-foreground" />
        ) : first.rework?.status === "running" ? (
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-status-running"
            aria-label="Being reworked"
          />
        ) : (
          <KindIcon kind={kindOf(first)} />
        )}
        {/* The whole title, over two lines when it needs them; what it belongs to goes under it. */}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "line-clamp-2 font-medium",
              done && "font-normal text-muted-foreground line-through",
            )}
          >
            {item.type === "bundle" ? item.label : plainTitle(view.doc, first)}
          </span>
          {context && (
            <span className="block truncate text-2xs leading-4 text-muted-foreground">
              {context}
            </span>
          )}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {done ? (
            <span
              className={cn(
                "text-2xs",
                first.status === "accepted" ? "text-status-done" : "text-muted-foreground",
              )}
            >
              {first.status === "accepted" ? "Accepted" : "Rejected"}
            </span>
          ) : (
            tag && <TagPill tag={tag} />
          )}
        </span>
      </button>
    </li>
  );
}

/** Accept every routine change waiting, after saying how many. */
function AcceptRoutine({
  projectId,
  view,
  tier,
}: {
  projectId: string;
  view: StudioView;
  tier: ReviewTier;
}) {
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
        {verbAll(view, changes)} ({changes.length})
      </DecideButton>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {verbAll(view, changes)} the other {changes.length}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They go to the Backlog, ready to send. Nothing is built until you send it. The ones
              above stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction onClick={() => decide.mutate({ changes, decision: "accept" })}>
              {verbAll(view, changes).replace(" all", "")} {changes.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const TIER_DOT = {
  needs: "bg-primary",
  quick: "bg-status-running",
  routine: "bg-muted-foreground/50",
} as const;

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
      quiet={tier.tier === "quick"}
      onSelect={onSelect}
    />
  );
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      data-testid={`studio-tier-${tier.tier}`}
    >
      <div
        className={cn(
          "sticky top-0 z-10 flex min-h-8 items-center gap-2 bg-muted/70 px-4 py-1.5 backdrop-blur-sm",
          open && "border-b border-border",
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          title={info.help}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <span className={cn("size-2 shrink-0 rounded-full", TIER_DOT[tier.tier])} />
          <span className="shrink-0 text-xs font-semibold">{info.label}</span>
          <span
            className={cn(
              "inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full px-1.5 text-3xs font-medium tabular-nums",
              tier.waiting === 0
                ? "bg-status-done/10 text-status-done"
                : "bg-background text-foreground ring-1 ring-border",
            )}
            title={tier.waiting === 0 ? "All decided" : `${tier.waiting} waiting`}
          >
            {tier.waiting === 0 ? "Done" : tier.waiting}
          </span>
          <span className="hidden min-w-0 truncate text-2xs text-muted-foreground 2xl:inline">
            {info.help}
          </span>
        </button>
        {tier.tier === "routine" && <AcceptRoutine projectId={projectId} view={view} tier={tier} />}
      </div>
      {open && (
        <>
          {tier.flat.length > 0 && (
            <ul className="divide-y divide-border/60">{tier.flat.map((i) => row(i, true))}</ul>
          )}
          {tier.features.map((f) => (
            <div key={f.name}>
              <div className="group/row flex h-7 items-center gap-2 border-y border-border/60 bg-muted/25 pr-4 pl-4 first:border-t-0">
                <span className="min-w-0 truncate text-3xs font-medium tracking-wider text-muted-foreground/80 uppercase">
                  {f.name}
                </span>
                <div className="ml-auto">
                  <Bulk
                    projectId={projectId}
                    view={view}
                    changes={f.groups.flatMap((g) => g.items.flatMap(changesOf))}
                  />
                </div>
              </div>
              {f.groups.map((g) => (
                <div key={g.key} data-testid="studio-change-group">
                  <ul className="divide-y divide-border/60">{g.items.map((i) => row(i))}</ul>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
