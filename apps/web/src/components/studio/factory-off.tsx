import { isFactoryMode } from "@codefactory/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AutonomyDialog } from "@/components/factory/autonomy-dialog";
import { Button } from "@/components/ui/button";
import { useProject } from "@/lib/queries";
import { studioKeys } from "@/lib/studio";

/**
 * Why the factory won't build what was sent yet, with the way to switch it on right there: the
 * mode settings open on Automated Workflow, showing what is still missing (such as a budget).
 */
export function FactoryOff({ projectId, note }: { projectId: string; note: string | null }) {
  const [open, setOpen] = useState(false);
  const project = useProject(projectId);
  const queryClient = useQueryClient();
  if (!project || !note) return null;
  const off = !isFactoryMode(project.autonomyMode);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="studio-factory-off">
      <p className="min-w-0 flex-1 text-xs text-status-waiting">{note}</p>
      {off && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Turn on the factory
        </Button>
      )}
      <AutonomyDialog
        project={project}
        open={open}
        initialMode={off ? "software_factory" : undefined}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) void queryClient.invalidateQueries({ queryKey: studioKeys.view(projectId) });
        }}
      />
    </div>
  );
}
