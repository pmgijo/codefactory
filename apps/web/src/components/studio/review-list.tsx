import type { StudioChange, StudioView } from "@codefactory/contracts";
import { GitMerge, PencilLine, Plus, Scale } from "lucide-react";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { DecideActions, DecideButton } from "./decide-buttons";
import { type ChangeKind, disputed, kindOf, pathOf, plainTitle, sided } from "./review-model";

/**
 * The Review list: changes to pick a side on pinned at the top, then every other change under its
 * feature and capability, one compact line each. Selecting a line opens it in the pane beside;
 * features and capabilities can be accepted or rejected as a whole.
 */

interface CapabilityGroup {
  key: string;
  name: string;
  changes: StudioChange[];
}
interface FeatureGroup {
  name: string;
  groups: CapabilityGroup[];
}
export interface ReviewListModel {
  pinned: StudioChange[];
  features: FeatureGroup[];
  /** Every change in the order shown, for moving with the keyboard. */
  order: StudioChange[];
}

export function buildList(view: StudioView, changes: StudioChange[]): ReviewListModel {
  const pinned = changes.filter(sided);
  const features = new Map<string, Map<string, CapabilityGroup>>();
  for (const c of changes) {
    if (sided(c)) continue;
    const path = pathOf(view.doc, c);
    const feature = path.feature || "Across the map";
    const key = c.capabilityId ?? `feature:${feature}`;
    const caps = features.get(feature) ?? new Map<string, CapabilityGroup>();
    const g = caps.get(key) ?? { key, name: path.capability || "Across the feature", changes: [] };
    g.changes.push(c);
    caps.set(key, g);
    features.set(feature, caps);
  }
  const grouped = [...features.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, caps]) => ({
      name,
      groups: [...caps.values()].sort((a, b) => a.name.localeCompare(b.name)),
    }));
  const order = [...pinned, ...grouped.flatMap((f) => f.groups.flatMap((g) => g.changes))];
  return { pinned, features: grouped, order };
}

export function KindIcon({ kind, className }: { kind: ChangeKind; className?: string }) {
  const Icon = { new: Plus, changed: PencilLine, retire: GitMerge, decide: Scale }[kind];
  return (
    <Icon
      className={cn(
        "size-3.5 shrink-0",
        {
          new: "text-status-done",
          changed: "text-muted-foreground",
          retire: "text-muted-foreground",
          decide: "text-status-waiting",
        }[kind],
        className,
      )}
    />
  );
}

/** "3 new · 2 changed", for a feature's or capability's line. */
function mix(changes: StudioChange[]): string {
  const left = changes.filter((c) => c.status === "pending");
  if (left.length === 0) return "all decided";
  const n = (k: ChangeKind) => left.filter((c) => kindOf(c) === k).length;
  return [
    n("new") && `${n("new")} new`,
    n("changed") && `${n("changed")} changed`,
    n("retire") && `${n("retire")} to retire`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Bulk({
  projectId,
  changes,
  reveal,
}: {
  projectId: string;
  changes: StudioChange[];
  reveal?: boolean;
}) {
  const open = changes.filter((c) => c.status === "pending" && !sided(c));
  const decide = useStudioAction(projectId, (c, id, decision: "accept" | "reject") =>
    c.studio.decideChanges(id, { ids: open.map((x) => x.id), decision, pick: null }),
  );
  if (open.length === 0) return <DecideActions>{null}</DecideActions>;
  return (
    <DecideActions reveal={reveal}>
      <DecideButton
        kind="reject"
        wide
        disabled={decide.isPending}
        onClick={() => decide.mutate("reject")}
      >
        Reject all
      </DecideButton>
      <DecideButton
        kind="accept"
        wide
        disabled={decide.isPending}
        onClick={() => decide.mutate("accept")}
      >
        Accept all
      </DecideButton>
    </DecideActions>
  );
}

function Row({
  view,
  change,
  selected,
  showPath,
  onSelect,
}: {
  view: StudioView;
  change: StudioChange;
  selected: boolean;
  showPath?: boolean;
  onSelect: (id: string) => void;
}) {
  const done = change.status !== "pending";
  const path = pathOf(view.doc, change);
  return (
    <li>
      <button
        type="button"
        data-testid="studio-change"
        data-change-id={change.id}
        aria-current={selected || undefined}
        onClick={() => onSelect(change.id)}
        className={cn(
          "relative flex h-8 w-full items-center gap-2 pr-5 pl-12 text-left text-xs outline-none",
          "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-1 focus-visible:ring-ring/50 focus-visible:ring-inset",
          selected &&
            "bg-accent before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary hover:bg-accent",
        )}
      >
        <KindIcon kind={kindOf(change)} />
        <span className={cn("min-w-0 truncate", done && "text-muted-foreground line-through")}>
          {plainTitle(view.doc, change)}
        </span>
        {showPath && path.feature && (
          <span className="min-w-0 truncate text-2xs text-muted-foreground">
            in {[path.feature, path.capability].filter(Boolean).join(" › ")}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2 text-2xs">
          {!done && change.op !== "dispute" && disputed(view.doc, change) && (
            <span
              className="text-status-waiting"
              title="The specialists who reviewed this change didn't all agree. Their views are in the panel."
            >
              Specialists disagree
            </span>
          )}
          {done && (
            <span
              className={
                change.status === "accepted" ? "text-status-done" : "text-muted-foreground"
              }
            >
              {change.status === "accepted" ? "Accepted" : "Rejected"}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

export function ReviewList({
  projectId,
  view,
  model,
  selectedId,
  onSelect,
}: {
  projectId: string;
  view: StudioView;
  model: ReviewListModel;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const row = (c: StudioChange, showPath = false) => (
    <Row
      key={c.id}
      view={view}
      change={c}
      selected={c.id === selectedId}
      showPath={showPath}
      onSelect={onSelect}
    />
  );
  return (
    <div data-testid="studio-review-list">
      {model.pinned.length > 0 && (
        <section className="border-b border-border">
          <div className="flex h-9 items-center gap-2 bg-status-waiting/5 px-5">
            <h3 className="text-xs font-semibold">Pick a side first</h3>
            <span className="text-2xs text-muted-foreground">
              Two sources or two specialists say different things; choose which to go with
            </span>
          </div>
          <ul>{model.pinned.map((c) => row(c, true))}</ul>
        </section>
      )}
      {model.features.map((f) => (
        <section key={f.name} className="border-b border-border">
          <div className="flex min-h-10 items-center gap-2 bg-muted/40 px-5 py-1.5">
            <h3 className="min-w-0 truncate text-xs font-semibold">{f.name}</h3>
            <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
              {mix(f.groups.flatMap((g) => g.changes))}
            </span>
            <div className="ml-auto">
              <Bulk projectId={projectId} changes={f.groups.flatMap((g) => g.changes)} />
            </div>
          </div>
          {f.groups.map((g) => (
            <div key={g.key} data-testid="studio-change-group">
              <div className="group/row flex h-9 items-center gap-2 pr-5 pl-8">
                <span className="min-w-0 truncate text-xs font-medium">{g.name}</span>
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                  {mix(g.changes)}
                </span>
                <div className="ml-auto">
                  <Bulk projectId={projectId} changes={g.changes} reveal />
                </div>
              </div>
              <ul>{g.changes.map((c) => row(c))}</ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
