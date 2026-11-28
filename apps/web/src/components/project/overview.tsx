import type { Project, Session, WorkSummary } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { MessageSquarePlus } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { FactoryPanel } from "@/components/factory/factory-panel";
import { Button } from "@/components/ui/button";
import { ProjectSpendCard } from "@/components/usage/project-spend-card";
import { ContextCard } from "./context-card";
import { SessionsList } from "./lists";
import { NowNext } from "./now-next";
import { OverviewStats } from "./overview-stats";

/** How many sessions the Overview lists before pointing to the Sessions tab. */
const RECENT = 5;

/** What a project shows before it has a session: how to start one. */
export function EmptySessions({ projectId }: { projectId: string }) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground"
      data-testid="sessions-empty"
    >
      <p>
        No active sessions. A session is one agent working on one task, in its own worktree and
        branch.
      </p>
      <Button size="sm" asChild>
        <Link to="/projects/$projectId/new" params={{ projectId }}>
          <MessageSquarePlus /> Start a session
        </Link>
      </Button>
    </div>
  );
}

/**
 * A project's Overview (§13): four numbers, what is running and what is next, the factory when
 * the project is one, the latest sessions beside its Context, and spend.
 */
export function ProjectOverview({
  project,
  work,
  sessions,
  factory,
  titleOf,
}: {
  project: Project;
  work: WorkSummary[];
  /** The project's active sessions, most recent first. */
  sessions: Session[];
  factory: boolean;
  titleOf: (sessionId: string | null) => string | null;
}) {
  const projectId = project.id;
  return (
    <>
      <OverviewStats project={project} />
      <NowNext work={work} projectId={projectId} titleOf={titleOf} />
      {factory && <FactoryPanel project={project} />}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <section aria-label="Sessions">
          <div className="mb-2 flex items-center gap-2">
            <SectionLabel>Sessions</SectionLabel>
            {sessions.length > RECENT && (
              <Link
                to="/projects/$projectId"
                params={{ projectId }}
                search={{ tab: "sessions" }}
                className="ml-auto text-2xs text-muted-foreground hover:text-foreground"
              >
                All {sessions.length} →
              </Link>
            )}
          </div>
          {sessions.length > 0 ? (
            <SessionsList sessions={sessions.slice(0, RECENT)} />
          ) : (
            <EmptySessions projectId={projectId} />
          )}
        </section>
        <ContextCard projectId={projectId} />
      </div>
      <ProjectSpendCard projectId={projectId} />
    </>
  );
}
