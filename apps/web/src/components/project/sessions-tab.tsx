import type { Session } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { ProjectSpendStrip } from "@/components/usage/project-spend-strip";
import { canBulkArchive } from "@/lib/bulk-archive";
import type { SessionView } from "@/lib/session-filter";
import { cn } from "@/lib/utils";
import { BulkArchiveBar } from "./bulk-archive-bar";
import { EmptySessions } from "./empty-sessions";
import { ArchivedSessionsList, SessionsList } from "./lists";

/**
 * A project's Sessions tab (§13): every active session, or the archived ones (the sidebar's
 * "N archived" row opens those). The views are `archived` in the address, so Back works.
 * **Select** turns on bulk archive for the active ones (`BulkArchiveBar`).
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
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Only sessions still listed and archivable stay selected (one may start working meanwhile).
  const selected = new Set(
    active.filter((s) => picked.has(s.id) && canBulkArchive(s)).map((s) => s.id),
  );
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
        {view === "active" && active.length > 0 && !selecting && (
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setSelecting(true)}>
            <ListChecks /> Select
          </Button>
        )}
      </div>
      {view === "active" && selecting && active.length > 0 && (
        <BulkArchiveBar
          sessions={active}
          selected={selected}
          onSelect={setPicked}
          onDone={stopSelecting}
        />
      )}
      {view === "archived" ? (
        <ArchivedSessionsList projectId={projectId} />
      ) : active.length > 0 ? (
        <SessionsList sessions={active} selection={selecting ? { selected, toggle } : undefined} />
      ) : (
        <EmptySessions projectId={projectId} />
      )}
    </section>
  );
}
