import { VisionEditor } from "@/components/factory/vision-editor";
import { ProjectFrame } from "@/components/project/project-frame";

/** The Vision tab (§10.1): the vision file, required for the software and dark factory. */
export function VisionPage({ projectId }: { projectId: string }) {
  return (
    <ProjectFrame projectId={projectId} section="vision">
      <VisionEditor projectId={projectId} />
    </ProjectFrame>
  );
}
