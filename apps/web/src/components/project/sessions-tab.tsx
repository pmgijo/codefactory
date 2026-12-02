import type { Session } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { SectionLabel } from "@/components/common/bits";
import { ProjectSpendStrip } from "@/components/usage/project-spend-strip";
import type { SessionView } from "@/lib/session-filter";
import { cn } from "@/lib/utils";
import { EmptySessions } from "./empty-sessions";
import { ArchivedSessionsList, SessionsList } from "./lists";

/**
 * A project's Sessions tab (§13): every active session, or the archived ones (the sidebar's
 * "N archived" row opens those). The views are `archived` in the address, so Back works.
 */
export function SessionsTab({
  projectId,
  view,
  active,
  counts,
}: {
  projectId: string;
  view: SessionView;
  active: Session[];
  counts: Record<SessionView, number>;
}) {
  const navigate = useNavigate();
  const show = (next: SessionView) =>
    void navigate({
      to: "/projects/$projectId",
      params: { projectId },
      search: next === "archived" ? { tab: "sessions", archived: true } : { tab: "sessions" },
      replace: true,
    });
  return (
    <section aria-label="Sessions">
      {view === "active" && <ProjectSpendStrip projectId={projectId} />}
      <div className="mb-2 flex items-center gap-3">
        <SectionLabel>Sessions</SectionLabel>
        <div className="flex items-center gap-1" role="tablist" aria-label="Show">
          {(["active", "archived"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => show(v)}
              className={cn(
                "rounded-md px-2 py-0.5 text-2xs text-muted-foreground transition-colors hover:text-foreground",
                view === v && "bg-accent text-foreground",
              )}
            >
              {v === "active" ? "Active" : "Archived"} · {counts[v]}
            </button>
          ))}
        </div>
      </div>
      {view === "archived" ? (
        <ArchivedSessionsList projectId={projectId} />
      ) : active.length > 0 ? (
        <SessionsList sessions={active} />
      ) : (
        <EmptySessions projectId={projectId} />
      )}
    </section>
  );
}
