import type { Project } from "@codefactory/contracts";
import { Archive } from "lucide-react";
import { useState } from "react";
import { SettingsSection } from "@/components/settings/settings-ui";
import { ArchiveProjectDialog } from "@/components/shell/sidebar/archive-project-dialog";
import { Button } from "@/components/ui/button";
import { useSnapshotData } from "@/lib/queries";

const NO_SESSIONS: never[] = [];

/**
 * The end of a project's Settings: removing the project from CodeFactory. It archives the
 * project, with the same confirmation as the project menu (`ArchiveProjectDialog`), so the
 * project folder itself is never touched and adding the folder again brings it back.
 */
export function RemoveProject({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const sessions = useSnapshotData((s) => s.sessions, NO_SESSIONS).filter(
    (s) => s.projectId === project.id,
  );
  return (
    <SettingsSection
      title="Remove project"
      description="Take this project out of CodeFactory. Its automations and factory stop, and its sessions' worktrees are removed, except any with uncommitted changes. The project's folder is not changed, and adding the same folder again brings it back."
    >
      <div className="flex justify-start">
        <Button variant="destructive" size="sm" onClick={() => setOpen(true)}>
          <Archive />
          Remove {project.name}…
        </Button>
      </div>
      <ArchiveProjectDialog
        project={project}
        sessions={sessions}
        open={open}
        onOpenChange={setOpen}
      />
    </SettingsSection>
  );
}
