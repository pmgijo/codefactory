import type { Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Bot } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { ageShort, statusTone } from "@/lib/format";
import { useSnapshotData } from "@/lib/queries";

const NONE: Session[] = [];

/** Agent sessions that are working right now, newest first. Waiting ones live under Needs you. */
export function useWorkingSessions(): Session[] {
  return useSnapshotData(
    (s) =>
      s.sessions
        .filter((x) => x.role === "agent" && !x.archivedAt && statusTone[x.status] === "running")
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    NONE,
  );
}

/**
 * What agents are doing across every project (§13): one row per working session, with the
 * project, what it is on now and how long it has been going. Hidden while nothing runs.
 */
export function WorkingNow({ sessions }: { sessions: Session[] }) {
  const projects = useSnapshotData((s) => s.projects, []);
  if (sessions.length === 0) return null;
  return (
    <section aria-label="Working now" data-testid="home-working">
      <SectionLabel className="mb-2 flex items-center gap-2">
        Working now
        <span className="rounded-full bg-status-running/15 px-1.5 text-status-running tabular-nums">
          {sessions.length}
        </span>
      </SectionLabel>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {sessions.map((s) => {
          const project = projects.find((p) => p.id === s.projectId);
          return (
            <li key={s.id}>
              <Link
                to="/sessions/$sessionId"
                params={{ sessionId: s.id }}
                className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-accent/40"
              >
                <span className="flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-status-running/13 text-status-running">
                  <Bot className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {s.title ?? s.purpose}
                  </span>
                  <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    {project && <ProjectTile project={project} />}
                    {project?.name ?? (s.projectId === null && "Chief's helper")}
                    {s.progress?.text && (
                      <span className="truncate">
                        · <span className="text-shine">{s.progress.text}</span>
                      </span>
                    )}
                  </span>
                </span>
                <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                  {ageShort(s.createdAt)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
