import { StudioDoc, type StudioView } from "@codefactory/contracts";
import type { StudioApi } from "../studio-api";

/**
 * Product Studio in the mock: one in-memory record per project, so the pages can be tried
 * without a server.
 */
export function mockStudioApi(): StudioApi {
  const docs = new Map<string, StudioDoc>();
  const doc = (projectId: string): StudioDoc => {
    const found = docs.get(projectId);
    if (found) return found;
    const at = new Date().toISOString();
    const fresh = StudioDoc.parse({ projectId, createdAt: at, updatedAt: at });
    docs.set(projectId, fresh);
    return fresh;
  };
  const view = (projectId: string): StudioView => ({
    doc: doc(projectId),
    progress: {},
    handoff: { ready: true, reason: null, note: null },
  });
  return {
    view: async (projectId) => view(projectId),
  };
}
