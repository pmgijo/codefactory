import type { HandStudioStoriesResponse, StudioView } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Factory } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { useProject } from "@/lib/queries";
import { studioKeys } from "@/lib/studio";
import type { StoryRow } from "@/lib/studio-backlog";
import { FactoryOff } from "./factory-off";

/**
 * Send to factory: confirm in a small panel under the button (no dialog), then put each
 * accepted story in the factory's queue, which builds it once the factory is on. Stories that aren't
 * accepted, or are already with the factory, are left out and said so.
 */
export function HandToFactory({
  projectId,
  view,
  rows,
  onDone,
  variant = "default",
}: {
  projectId: string;
  view: StudioView;
  rows: StoryRow[];
  onDone: () => void;
  variant?: "default" | "outline";
}) {
  const [open, setOpen] = useState(false);
  const project = useProject(projectId);
  const client = useClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const accepted = rows.filter((r) => r.story.status === "accepted");
  const hand = useMutation({
    mutationFn: (ids: string[]) => client.studio.handStories(projectId, ids),
    onSuccess: (res: HandStudioStoriesResponse) => {
      queryClient.setQueryData(studioKeys.view(projectId), res.view);
      if (res.handed.length > 0) {
        toast.success(
          `Sent ${res.handed.length} ${res.handed.length === 1 ? "story" : "stories"} to the factory`,
          {
            description:
              res.view.handoff.note ??
              "What others build on first, then the highest impact. The factory builds each and opens its pull request.",
            action: {
              label: "View",
              onClick: () =>
                void navigate({
                  to: "/projects/$projectId",
                  params: { projectId },
                  search: { tab: "factory" },
                }),
            },
          },
        );
      }
      // Something failed partway: say which, and offer to send just those again.
      const retry = res.failed.filter((f) => f.message !== "Already handed to the factory");
      if (retry.length > 0)
        toast.error(
          `${retry.length} ${retry.length === 1 ? "story" : "stories"} didn't go: ${retry[0]?.message}`,
          {
            action: { label: "Retry", onClick: () => hand.mutate(retry.map((f) => f.storyId)) },
          },
        );
      if (res.jiraError)
        toast.error(res.jiraError, { description: "The stories went to the factory." });
      setOpen(false);
      onDone();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });
  const { handoff } = view;
  const repo = project?.kind === "github" ? `${project.github.owner}/${project.github.repo}` : null;
  return (
    <div className="relative">
      <Button
        size="sm"
        variant={variant}
        disabled={accepted.length === 0 || !handoff.ready}
        title={
          handoff.reason ??
          (accepted.length === 0
            ? "Nothing is ready yet: open a capability and accept its stories first"
            : "Send each accepted story straight to the factory to build")
        }
        onClick={() => setOpen(!open)}
      >
        <Factory /> Send to factory
        <span className="rounded-full bg-primary-foreground/20 px-1.5 text-2xs tabular-nums">
          {accepted.length} ready
        </span>
      </Button>
      {open && (
        <section
          aria-label="Send to factory"
          className="absolute top-full right-0 z-30 mt-1.5 w-[26rem] space-y-2 rounded-md border border-border bg-popover p-3 text-left shadow-lg"
          data-testid="studio-hand-panel"
        >
          <div className="space-y-1">
            <h3 className="text-sm font-medium">
              Send {accepted.length} {accepted.length === 1 ? "story" : "stories"} to the factory?
            </h3>
            <p className="text-xs text-muted-foreground">
              Each goes straight into the factory's queue with its acceptance criteria, the quality
              bar, any of the old app's rules, the apps to change and the sources behind it. Work
              that others build on goes first, then the highest impact. Bugs go as bugs. The factory
              builds each one and opens its pull request
              {repo ? ` in ${repo}` : ""}; the story follows it until it merges.
            </p>
          </div>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-xs scroll-thin">
            {accepted.map((r) => (
              <li key={r.story.id} className="flex gap-2">
                <span className="text-muted-foreground">•</span>
                <span className="min-w-0">
                  {r.story.title}{" "}
                  <span className="text-muted-foreground">
                    ({r.story.acceptanceCriteria.length} criteria)
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {rows.length > accepted.length && (
            <p className="text-2xs text-muted-foreground">
              {rows.length - accepted.length} selected{" "}
              {rows.length - accepted.length === 1 ? "story isn't" : "stories aren't"} accepted yet
              or already with the factory, and stay here.
            </p>
          )}
          <FactoryOff projectId={projectId} note={handoff.note} />
          <div className="flex gap-1.5">
            <Button
              size="sm"
              disabled={hand.isPending}
              onClick={() => hand.mutate(accepted.map((r) => r.story.id))}
            >
              Send {accepted.length} {accepted.length === 1 ? "story" : "stories"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
