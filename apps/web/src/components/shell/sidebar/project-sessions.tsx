import type { Session } from "@codefactory/contracts";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { rowBase } from "./nav-row";
import { SessionRow } from "./session-row";

/** Sessions shown under a project before "Show N more". */
const LIMIT = 6;

/**
 * A project's agent sessions, listed directly under it (§13): the ones that need you first, then
 * the running ones, then the rest by recency (`ProjectGroup` sorts them). The Assistant and the
 * automations are tabs of the project, so they are not rows here.
 */
export function ProjectSessions({
  sessions,
  slim = false,
}: {
  sessions: Session[];
  slim?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? sessions : sessions.slice(0, LIMIT);
  if (sessions.length === 0) {
    return (
      <p
        className="px-2 py-1 pl-7 text-2xs text-muted-foreground/70"
        data-testid="sidebar-no-sessions"
      >
        No sessions yet
      </p>
    );
  }
  return (
    <>
      {visible.map((s) => (
        <SessionRow key={s.id} session={s} slim={slim} />
      ))}
      {sessions.length > LIMIT && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className={cn(rowBase, "h-7 text-xs text-muted-foreground", slim ? "pl-5" : "pl-7")}
        >
          {showAll ? "Show less" : `Show ${sessions.length - LIMIT} more`}
        </button>
      )}
    </>
  );
}
