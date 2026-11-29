import type { Project } from "@codefactory/contracts";
import { useParams } from "@tanstack/react-router";
import { useProject, useSession } from "@/lib/queries";

/** The project the page on screen belongs to: a project page, or a session of one. */
export function useCurrentProject(): Project | undefined {
  const { projectId, sessionId } = useParams({ strict: false }) as {
    projectId?: string;
    sessionId?: string;
  };
  const session = useSession(sessionId);
  return useProject(projectId ?? session?.projectId);
}
