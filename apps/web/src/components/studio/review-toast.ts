import type { StudioChange, StudioView } from "@codefactory/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

/**
 * What accepting changes did, said in a toast with a way to the Backlog: "Added 1 epic and 4
 * stories to the Backlog", "Updated Site visit". Accepting is the yes to the stories it adds, so
 * they are ready for the factory there.
 */
export function acceptedLine(changes: StudioChange[]): string {
  let epics = 0;
  let stories = 0;
  let capabilities = 0;
  for (const c of changes) {
    if (c.op === "add-capability") {
      capabilities++;
      epics += c.capability?.epics.length ?? 0;
      stories += c.capability?.epics.reduce((n, e) => n + e.stories.length, 0) ?? 0;
    } else if (c.op === "add-epic") {
      epics++;
      stories += c.epic?.stories.length ?? 0;
    } else if (c.op === "add-story") stories++;
  }
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const added = [
    capabilities && n(capabilities, "capability", "capabilities"),
    epics && n(epics, "epic", "epics"),
    stories && n(stories, "story", "stories"),
  ].filter(Boolean) as string[];
  if (added.length > 0) {
    const list =
      added.length > 1 ? `${added.slice(0, -1).join(", ")} and ${added.at(-1)}` : added[0];
    return `Added ${list} to the Backlog`;
  }
  const only = changes[0];
  if (changes.length === 1 && only) {
    return `Updated ${only.capability?.name ?? only.title.replace(/^[A-Z][a-z]+ (the )?/, "")}`;
  }
  return `Accepted ${changes.length} changes; the map is updated`;
}

export function useAcceptedToast(projectId: string) {
  const navigate = useNavigate();
  return (changes: StudioChange[]) => {
    if (changes.length === 0) return;
    toast.success(acceptedLine(changes), {
      action: {
        label: "View",
        onClick: () =>
          void navigate({
            to: "/projects/$projectId/studio",
            params: { projectId },
            search: { page: "backlog" },
          }),
      },
    });
  };
}

/**
 * Watches for a Break down to finish and says what it proposed, with a way to Review: "4 stories
 * for Site visit wait in Review". A breakdown is a run focused on one capability.
 */
export function useBreakdownToast(projectId: string, view: StudioView | undefined) {
  const navigate = useNavigate();
  const watching = useRef<string | null>(null);
  useEffect(() => {
    if (!view) return;
    const running = view.doc.scans.find((s) => s.status === "running" && s.progress?.total === 1);
    if (running) {
      watching.current = running.id;
      return;
    }
    const id = watching.current;
    if (!id) return;
    const run = view.doc.scans.find((s) => s.id === id);
    if (!run || run.status === "running") return;
    watching.current = null;
    if (run.status !== "done") return;
    const stories = view.doc.changes
      .filter((c) => c.runId === id && c.status === "pending")
      .reduce((n, c) => n + (c.epic?.stories.length ?? (c.story ? 1 : 0)), 0);
    toast.success(
      stories
        ? `${stories} ${stories === 1 ? "story" : "stories"} for ${run.focus} ${stories === 1 ? "waits" : "wait"} in Review`
        : `The panel found nothing to add for ${run.focus}`,
      stories
        ? {
            action: {
              label: "View",
              onClick: () =>
                void navigate({
                  to: "/projects/$projectId/studio",
                  params: { projectId },
                  search: { page: "review" },
                }),
            },
          }
        : undefined,
    );
  }, [view, projectId, navigate]);
}
