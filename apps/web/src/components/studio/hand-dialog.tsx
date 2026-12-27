import type { HandStudioStoriesResponse, StudioView } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Factory } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { useProject } from "@/lib/queries";
import { studioKeys } from "@/lib/studio";
import type { StoryRow } from "@/lib/studio-backlog";

/**
 * Hand to Factory: confirm in a panel under the selection (no dialog), then raise one GitHub
 * issue per accepted story, labelled for the factory. Stories that aren't accepted are left out and said so.
 */
export function HandToFactory({
  projectId,
  view,
  rows,
  onDone,
}: {
  projectId: string;
  view: StudioView;
  rows: StoryRow[];
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const project = useProject(projectId);
  const client = useClient();
  const queryClient = useQueryClient();
  const accepted = rows.filter((r) => r.story.status === "accepted");
  const hand = useMutation({
    mutationFn: () =>
      client.studio.handStories(
        projectId,
        accepted.map((r) => r.story.id),
      ),
    onSuccess: (res: HandStudioStoriesResponse) => {
      queryClient.setQueryData(studioKeys.view(projectId), res.view);
      if (res.handed.length > 0) {
        toast.success(
          res.handed.length === 1
            ? `Handed to the factory as issue #${res.handed[0]?.number}`
            : `Handed ${res.handed.length} stories to the factory`,
        );
      }
      for (const f of res.failed) toast.error(f.message);
      if (res.jiraError)
        toast.error(res.jiraError, { description: "The GitHub issues were raised." });
      setOpen(false);
      onDone();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });
  const { handoff } = view;
  const repo = project?.kind === "github" ? `${project.github.owner}/${project.github.repo}` : null;
  return (
    <>
      <Button
        size="sm"
        disabled={accepted.length === 0 || !handoff.ready}
        title={handoff.reason ?? (accepted.length === 0 ? "Accept the stories first" : undefined)}
        onClick={() => setOpen(true)}
      >
        <Factory /> Hand to Factory
      </Button>
      {open && (
        <section
          aria-label="Hand to Factory"
          className="order-last basis-full space-y-2 rounded-md border border-border bg-panel p-3"
          data-testid="studio-hand-panel"
        >
          <div className="space-y-1">
            <h3 className="text-[13px] font-medium">
              Hand {accepted.length} {accepted.length === 1 ? "story" : "stories"} to the factory?
            </h3>
            <p className="text-xs text-muted-foreground">
              Each becomes a GitHub issue{repo ? ` in ${repo}` : ""}, labelled for the factory, with
              its acceptance criteria as a checklist. The factory builds it like any other issue,
              and the story follows its pull request until it merges.
              {handoff.jira &&
                ` It's raised in Jira too (${handoff.jira}), under an epic for its epic, with a link to the issue.`}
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
              {rows.length - accepted.length === 1 ? "story isn't" : "stories aren't"} accepted and
              will stay here.
            </p>
          )}
          {handoff.note && <p className="text-xs text-status-waiting">{handoff.note}</p>}
          <div className="flex gap-1.5">
            <Button size="sm" disabled={hand.isPending} onClick={() => hand.mutate()}>
              Raise {accepted.length} {accepted.length === 1 ? "issue" : "issues"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
