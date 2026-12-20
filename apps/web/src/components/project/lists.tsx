import type { Session } from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArchiveRestore, Loader2 } from "lucide-react";
import { IssueBadge, PrBadge, ProviderMark } from "@/components/common/bits";
import { StatusDot } from "@/components/common/status-dot";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SessionCostCell } from "@/components/usage/session-cost";
import { useArchivedSessions } from "@/lib/archived-sessions";
import { canBulkArchive } from "@/lib/bulk-archive";
import { ageShort, statusLabel } from "@/lib/format";
import { useSessionActions } from "@/lib/session-actions";
import { cn } from "@/lib/utils";

const startedBy = { user: "You", orchestrator: "Chief", pm: "Assistant", automation: "Automation" };

/** Unarchive from the list; sits above the row's stretched link. */
function UnarchiveButton({ session }: { session: Session }) {
  const actions = useSessionActions(session);
  return (
    <Button
      size="xs"
      variant="outline"
      className="relative z-10"
      onClick={actions.unarchive}
      aria-label={`Unarchive ${session.title ?? session.purpose}`}
    >
      <ArchiveRestore /> Unarchive
    </Button>
  );
}

const emptyBox =
  "rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground";

/**
 * A project's archived sessions (its agents and its PM's earlier conversations), most recently
 * archived first, paged from the server (the snapshot carries only the recent ones).
 */
export function ArchivedSessionsList({ projectId }: { projectId: string }) {
  const { data, error, isPending, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useArchivedSessions(projectId);
  const sessions = data?.pages.flatMap((p) => p.sessions) ?? [];
  if (isPending) return <Skeleton className="h-24 rounded-xl" />;
  if (error && sessions.length === 0) {
    return <p className={emptyBox}>Couldn't load the archived sessions: {error.message}</p>;
  }
  if (sessions.length === 0) {
    return (
      <p className={emptyBox}>
        No archived sessions. Archive one from its menu to tidy the sidebar.
      </p>
    );
  }
  return (
    <>
      <SessionsList sessions={sessions} />
      {hasNextPage && (
        <div className="flex justify-center pt-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage && <Loader2 className="animate-spin" />}
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

/** Row checkboxes for bulk archive (`BulkArchiveBar`). */
export interface SessionSelection {
  selected: ReadonlySet<string>;
  toggle: (id: string) => void;
}

/**
 * A project's agent sessions; archived ones get an Unarchive action. With `selection`, each row
 * starts with a checkbox; one that is working or waiting on you can't be picked. While selecting,
 * a click on a row picks it and a double click opens it, so a click beside the checkbox doesn't
 * lose the selection; Enter and a modified click still open it.
 */
export function SessionsList({
  sessions,
  selection,
}: {
  sessions: Session[];
  selection?: SessionSelection;
}) {
  const navigate = useNavigate();
  const pick = (s: Session) => {
    if (selection && canBulkArchive(s)) selection.toggle(s.id);
  };
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      {sessions.map((s) => (
        <div
          key={s.id}
          data-session-id={s.id}
          className={cn(
            "relative grid items-center gap-3 border-b border-border px-3.5 py-2 text-[13px] transition-colors last:border-0 hover:bg-accent/40",
            selection
              ? "grid-cols-[16px_16px_minmax(0,1fr)_96px_110px_64px_auto]"
              : "grid-cols-[16px_minmax(0,1fr)_96px_110px_64px_auto]",
            selection?.selected.has(s.id) && "bg-accent/30",
          )}
        >
          {selection && (
            <input
              type="checkbox"
              className="relative z-10 size-3.5 accent-primary disabled:opacity-40"
              checked={selection.selected.has(s.id)}
              disabled={!canBulkArchive(s)}
              title={canBulkArchive(s) ? undefined : "Working or waiting on you"}
              onChange={() => selection.toggle(s.id)}
              aria-label={`Select ${s.title ?? s.purpose}`}
            />
          )}
          <StatusDot status={s.status} />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              {/* The link covers the whole row; buttons above it stay clickable. */}
              <Link
                to="/sessions/$sessionId"
                params={{ sessionId: s.id }}
                onClick={(e) => {
                  // Enter (detail 0) and a modified click open it as usual.
                  if (!selection || e.detail === 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  if (e.detail === 1) pick(s);
                }}
                onDoubleClick={() => {
                  if (!selection) return;
                  pick(s); // undo the pick of the double click's first click
                  void navigate({ to: "/sessions/$sessionId", params: { sessionId: s.id } });
                }}
                className="truncate font-medium outline-none after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {s.title ?? s.purpose}
              </Link>
              {s.issue && <IssueBadge issue={s.issue} />}
              {s.pr && <PrBadge pr={s.pr} />}
            </span>
            <span className="block truncate font-mono text-3xs text-muted-foreground">
              {s.workKey}
              {s.branch && ` · ${s.branch}`}
            </span>
          </span>
          <span className="text-2xs text-muted-foreground">{statusLabel[s.status]}</span>
          <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            <ProviderMark provider={s.provider} /> {startedBy[s.startedBy.kind]}
          </span>
          <span className="text-right text-2xs tabular-nums">
            <SessionCostCell sessionId={s.id} />
          </span>
          {s.archivedAt && s.role !== "agent" ? (
            // An earlier PM conversation stays archived: a newer one holds the role (§8.1).
            <span className="text-right text-2xs text-muted-foreground">Read-only</span>
          ) : s.archivedAt ? (
            <UnarchiveButton session={s} />
          ) : (
            <span className="w-11 text-right text-2xs text-muted-foreground tabular-nums">
              {ageShort(s.updatedAt)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
