import type { Project, Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { FolderPlus } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { MODE_LABEL } from "@/components/factory/meta";
import { ProjectTile } from "@/components/shell/sidebar/project-group";
import { Button } from "@/components/ui/button";
import { ProjectMonthSpend } from "@/components/usage/spend-chip";
import { statusTone } from "@/lib/format";
import { useSnapshotData } from "@/lib/queries";
import { useUiStore } from "@/stores/ui";

function counts(sessions: Session[], projectId: string) {
  const own = sessions.filter(
    (s) => s.projectId === projectId && s.role === "agent" && !s.archivedAt,
  );
  return {
    working: own.filter((s) => statusTone[s.status] === "running").length,
    waiting: own.filter((s) => s.status === "waiting").length,
  };
}

function ProjectCard({ project, sessions }: { project: Project; sessions: Session[] }) {
  const { working, waiting } = counts(sessions, project.id);
  const facts = [
    working > 0 && `${working} working`,
    waiting > 0 && `${waiting} need${waiting === 1 ? "s" : ""} you`,
  ].filter(Boolean);
  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId: project.id }}
      className="block rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary/30"
      data-testid="home-project-card"
    >
      <span className="flex items-center gap-2">
        <ProjectTile project={project} className="size-5 text-2xs" />
        <span className="min-w-0 truncate text-[13.5px] font-medium">{project.name}</span>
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
  );
}

/** Every project as a card: its mode, what is running or waiting, and the month's spend. */
export function HomeProjects() {
  const projects = useSnapshotData((s) => s.projects, []);
  const sessions = useSnapshotData((s) => s.sessions, []);
  const openAdd = useUiStore((s) => s.setAddProjectOpen);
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
      <div className="grid gap-3 sm:grid-cols-2">
        {projects.map((p) => (
          <ProjectCard key={p.id} project={p} sessions={sessions} />
        ))}
      </div>
    </section>
  );
}
