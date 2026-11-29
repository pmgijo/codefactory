import type { Project, Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { FolderPlus } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { StatusDot } from "@/components/common/status-dot";
import { MODE_LABEL } from "@/components/factory/meta";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { Button } from "@/components/ui/button";
import { ProjectMonthSpend } from "@/components/usage/spend-chip";
import { projectActivity, projectWorkers, TREE_MAX_PROJECTS } from "@/lib/project-tree";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { ProjectTreeRows } from "./project-tree-rows";

/** The live badge on a project that has work going: "Running" (blue) or "Needs you" (amber). */
function ActivityBadge({ state }: { state: "waiting" | "running" }) {
  const waiting = state === "waiting";
  return (
    <span
      data-testid="home-project-activity"
      data-state={state}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-full px-2 py-px text-3xs font-medium",
        waiting
          ? "bg-status-waiting/15 text-status-waiting"
          : "bg-status-running/15 text-status-running",
      )}
    >
      <StatusDot tone={state} />
      {waiting ? "Needs you" : "Running"}
    </span>
  );
}

/**
 * One project on Home: its name, mode and what it is doing. With `tree`, its Assistant and every
 * worker are listed under it. A project with work going is tinted and badged, so the active ones
 * stand out. The header is the link to the project; the tree's rows link to their own chats.
 */
function ProjectCard({
  project,
  sessions,
  tree,
}: {
  project: Project;
  sessions: Session[];
  tree: boolean;
}) {
  const workers = projectWorkers(sessions, project.id);
  const { state, running, waiting } = projectActivity(workers);
  const assistant = sessions
    .filter((s) => s.role === "pm" && s.projectId === project.id && !s.archivedAt)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  const facts = [
    running > 0 && `${running} working`,
    waiting > 0 && `${waiting} need${waiting === 1 ? "s" : ""} you`,
  ].filter(Boolean);
  return (
    <div
      data-testid="home-project-card"
      data-activity={state}
      className={cn(
        // Cards in a row are as tall as the tallest one, whatever their trees hold.
        "flex h-full flex-col rounded-xl border bg-card px-4 py-3 transition-colors",
        state === "waiting" && "border-status-waiting/40 bg-status-waiting/[0.03]",
        state === "running" && "border-status-running/40 bg-status-running/[0.03]",
        state === "idle" && "border-border hover:border-primary/30",
      )}
    >
      <Link
        to="/projects/$projectId"
        params={{ projectId: project.id }}
        className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center gap-2">
          <ProjectTile project={project} className="size-5 text-2xs" />
          <span className="min-w-0 truncate text-[13.5px] font-medium">{project.name}</span>
          {state !== "idle" && <ActivityBadge state={state} />}
          <span className="ml-auto shrink-0 rounded-full border border-border px-2 py-px text-3xs text-muted-foreground">
            {MODE_LABEL[project.autonomyMode]}
          </span>
        </span>
        <span className="mt-2 flex items-center gap-2 text-2xs text-muted-foreground">
          <span className={waiting > 0 ? "text-status-waiting" : undefined}>
            {facts.length > 0 ? facts.join(" · ") : "Nothing running"}
          </span>
          <ProjectMonthSpend projectId={project.id} className="ml-auto text-2xs" />
        </span>
      </Link>
      {tree && <ProjectTreeRows projectId={project.id} assistant={assistant} workers={workers} />}
    </div>
  );
}

/** Every project as a card: its mode, what is running or waiting, and the month's spend. */
export function HomeProjects() {
  const projects = useSnapshotData((s) => s.projects, []);
  const sessions = useSnapshotData((s) => s.sessions, []);
  const openAdd = useUiStore((s) => s.setAddProjectOpen);
  const tree = projects.length > 0 && projects.length <= TREE_MAX_PROJECTS;
  return (
    <section aria-label="Projects" data-testid="home-projects">
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>Projects</SectionLabel>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto text-muted-foreground"
          onClick={() => openAdd(true)}
        >
          <FolderPlus /> Add project
        </Button>
      </div>
      {/* Two cards to a row; with few projects each also lists its Assistant and workers. */}
      <div className="grid gap-3 sm:grid-cols-2">
        {projects.map((p) => (
          <ProjectCard key={p.id} project={p} sessions={sessions} tree={tree} />
        ))}
      </div>
    </section>
  );
}
