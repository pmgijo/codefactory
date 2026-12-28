import type { StudioChange, StudioView } from "@codefactory/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { ChangeRow, sided } from "./changes-review";
import { DecideActions, DecideButton } from "./decide-buttons";

/**
 * Review grouped by feature, then capability: each feature a header with Accept all, each
 * capability under it a row that folds, with how many of its changes are new, changed or wait for
 * a decision, and Accept or Reject for the whole capability. Open it to decide change by change.
 */

interface Group {
  key: string;
  name: string;
  domain: string;
  changes: StudioChange[];
}

function groupsOf(view: StudioView, changes: StudioChange[]): Group[] {
  const names = new Map(
    view.doc.domains.flatMap((d) =>
      d.capabilities.map((c) => [c.id, { name: c.name, domain: d.name }]),
    ),
  );
  const groups = new Map<string, Group>();
  for (const c of changes) {
    const key = c.capabilityId ?? `domain:${c.domain}`;
    const known = c.capabilityId ? names.get(c.capabilityId) : undefined;
    const name =
      known?.name ?? c.capability?.name ?? (c.capabilityId ? c.title : "Across the area");
    const g = groups.get(key) ?? { key, name, domain: known?.domain ?? c.domain, changes: [] };
    g.changes.push(c);
    groups.set(key, g);
  }
  return [...groups.values()].sort(
    (a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name),
  );
}

function mix(changes: StudioChange[]): string {
  const added = changes.filter((c) => c.op.startsWith("add-")).length;
  const decide = changes.filter(sided).length;
  const changed = changes.length - added - decide;
  return [added && `${added} new`, changed && `${changed} changed`, decide && `${decide} to decide`]
    .filter(Boolean)
    .join(" · ");
}

function GroupSection({
  projectId,
  view,
  group,
  open,
  onToggle,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  group: Group;
  open: boolean;
  onToggle: () => void;
  onShowDebate: (change: StudioChange) => void;
}) {
  const decide = useStudioAction(projectId, (c, id, decision: "accept" | "reject") =>
    c.studio.decideChanges(id, {
      // A conflict or dispute waits for its side to be picked, so Accept leaves it.
      ids: group.changes.filter((x) => decision === "reject" || !sided(x)).map((x) => x.id),
      decision,
      pick: null,
    }),
  );
  const acceptable = group.changes.filter((c) => !sided(c)).length;
  return (
    <li className="border-b border-border" data-testid="studio-change-group">
      <div className="group/row flex min-h-9 items-center gap-2 py-1 pr-5 pl-9">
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
          <span className="min-w-0 truncate text-xs font-medium">{group.name}</span>
          <span className="ml-2 shrink-0 text-2xs text-muted-foreground tabular-nums">
            {mix(group.changes)}
          </span>
        </button>
        <DecideActions reveal={!open}>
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
            disabled={decide.isPending || acceptable === 0}
            title={acceptable === 0 ? "Pick a side on each decision inside first" : undefined}
            onClick={() => decide.mutate("accept")}
          >
            Accept all
          </DecideButton>
        </DecideActions>
      </div>
      {open && (
        <ul className="border-t border-border bg-muted/20 pl-8">
          {group.changes.map((c) => (
            <ChangeRow
              key={c.id}
              projectId={projectId}
              view={view}
              change={c}
              onShowDebate={onShowDebate}
              grouped
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** A feature's header: its name, its capabilities and changes, and Accept or Reject for all. */
function FeatureHeader({
  projectId,
  name,
  groups,
}: {
  projectId: string;
  name: string;
  groups: Group[];
}) {
  const changes = groups.flatMap((g) => g.changes);
  const decide = useStudioAction(projectId, (c, id, decision: "accept" | "reject") =>
    c.studio.decideChanges(id, {
      ids: changes.filter((x) => decision === "reject" || !sided(x)).map((x) => x.id),
      decision,
      pick: null,
    }),
  );
  const acceptable = changes.filter((c) => !sided(c)).length;
  return (
    <div className="flex min-h-10 items-center gap-2 border-b border-border bg-muted/40 px-5 py-1.5">
      <h3 className="min-w-0 truncate text-xs font-semibold">{name}</h3>
      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
        {groups.length} {groups.length === 1 ? "capability" : "capabilities"} · {mix(changes)}
      </span>
      <div className="ml-auto">
        <DecideActions>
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
            disabled={decide.isPending || acceptable === 0}
            onClick={() => decide.mutate("accept")}
          >
            Accept all
          </DecideButton>
        </DecideActions>
      </div>
    </div>
  );
}

export function ChangeGroups({
  projectId,
  view,
  changes,
  onShowDebate,
}: {
  projectId: string;
  view: StudioView;
  changes: StudioChange[];
  onShowDebate: (change: StudioChange) => void;
}) {
  const groups = groupsOf(view, changes);
  const features = [...new Set(groups.map((g) => g.domain))];
  // A short review opens every capability; a long one starts folded so it reads as a list.
  const [open, setOpen] = useState<Set<string>>(() =>
    groups.length <= 4 ? new Set(groups.map((g) => g.key)) : new Set(),
  );
  const toggle = (key: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div>
      {features.map((f) => {
        const mine = groups.filter((g) => g.domain === f);
        return (
          <section key={f} aria-label={f} data-testid="studio-change-feature">
            <FeatureHeader projectId={projectId} name={f} groups={mine} />
            <ul>
              {mine.map((g) => (
                <GroupSection
                  key={g.key}
                  projectId={projectId}
                  view={view}
                  group={g}
                  open={open.has(g.key)}
                  onToggle={() => toggle(g.key)}
                  onShowDebate={onShowDebate}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
