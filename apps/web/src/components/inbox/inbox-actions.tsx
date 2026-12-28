import { githubPrId, type InboxItem } from "@codefactory/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink, Eye, GitMerge, GitPullRequest, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { SPOT_CHECKS_ANCHOR } from "@/components/factory/spot-checks";
import { ChecksBadge, ReviewDecisionBadge } from "@/components/github/github-bits";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { useGatedMerge } from "@/lib/merge-gates";
import { platform } from "@/lib/platform";
import { useLayoutStore } from "@/stores/layout";
import { RunFailedActions } from "./run-failed-actions";

const prIdOf = (item: InboxItem) =>
  item.projectId && item.pr ? githubPrId(item.projectId, item.pr.number) : null;

/** Live checks and review state of a `pr_review` item's PR. */
export function PrReviewStatus({ item }: { item: InboxItem }) {
  const client = useClient();
  const prId = prIdOf(item);
  const { data } = useQuery({
    queryKey: ["github", "pr", prId],
    queryFn: () => client.github.pr(prId ?? ""),
    enabled: Boolean(prId),
  });
  if (!data) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
      <ChecksBadge checks={data.checks} />
      <ReviewDecisionBadge decision={data.reviewDecision} />
      <span className="text-diff-add">+{data.additions}</span>
      <span className="text-diff-del">−{data.deletions}</span>
      <span>{data.files.length} files</span>
      {data.mergeable === "conflicting" && (
        <span className="text-status-failed">Merge conflicts</span>
      )}
    </div>
  );
}

/** The in-place answer for non-mirrored inbox items (§11.1); triage has its own card. */
export function InboxActions({ item }: { item: InboxItem }) {
  const client = useClient();
  const navigate = useNavigate();
  const openTab = useLayoutStore((s) => s.openRightTab);
  const fail = (e: Error) => toast.error("Couldn't update the item", { description: e.message });
  const dismiss = useMutation({
    mutationFn: () => client.resolveInbox(item.id, { status: "dismissed" }),
    onError: fail,
    onSuccess: () => toast.success("Dismissed"),
  });
  // Changed setup commands (#390): resolving allows them in new worktrees from then on.
  const allowSetup = useMutation({
    mutationFn: () => client.resolveInbox(item.id, { status: "resolved" }),
    onError: fail,
    onSuccess: () => toast.success("New worktrees run these setup commands from now on"),
  });
  // The head the item shows: the pull request the item's status line already reads. The merge
  // names it, so "Merge anyway" covers that commit and no other; without one it can't be given.
  const prId = prIdOf(item);
  const livePr = useQuery({
    queryKey: ["github", "pr", prId],
    queryFn: () => client.github.pr(prId ?? ""),
    enabled: Boolean(prId) && item.kind === "pr_review",
  });
  // The same check as the pull request panel's: red or unfinished gates open "Merge anyway".
  const {
    merge,
    dialog: mergeDialog,
    merged,
  } = useGatedMerge({
    prId,
    number: item.pr?.number,
    sha: livePr.data?.headSha ?? undefined,
  });
  // Archiving again retries the worktree removal; the server resolves the item when it works.
  // A container kept for work it hasn't pushed (#337) can be deleted anyway from here.
  const removeAgain = useMutation({
    mutationFn: async (force: boolean) => {
      if (!item.sessionId) throw new Error("This item has no session");
      return client.archiveSession(item.sessionId, { force });
    },
    onError: fail,
    onSuccess: (res) => {
      const { status, message, unpushed } = res.worktree;
      if (status === "removed") {
        toast.success(unpushed ? "Container deleted" : "Worktree removed", {
          description: message ?? undefined,
        });
      } else if (status === "kept_changes" && unpushed) {
        toast.warning("The container was kept: it holds work that isn't pushed", {
          description: [message, "Delete anyway deletes this work for good."]
            .filter(Boolean)
            .join(". "),
          action: { label: "Delete anyway", onClick: () => removeAgain.mutate(true) },
          duration: 20_000,
        });
      } else {
        toast.error("Couldn't remove the worktree", { description: message ?? undefined });
      }
    },
  });
  const busy =
    dismiss.isPending || merge.isPending || removeAgain.isPending || allowSetup.isPending;
  const dismissButton = (
    <Button size="sm" variant="outline" onClick={() => dismiss.mutate()} disabled={busy}>
      Dismiss
    </Button>
  );

  switch (item.kind) {
    case "pr_review": {
      const openPr = () => {
        if (item.sessionId) {
          openTab("github");
          void navigate({ to: "/sessions/$sessionId", params: { sessionId: item.sessionId } });
        } else if (item.pr) platform.openExternal(item.pr.url);
      };
      return (
        <>
          {merged ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-status-done">
              <GitMerge className="size-3.5" /> Merged
            </span>
          ) : (
            <Button
              size="sm"
              onClick={() => merge.mutate(undefined)}
              disabled={busy || !prIdOf(item)}
            >
              <GitMerge /> {merge.isPending ? "Merging…" : "Merge"}
            </Button>
          )}
          {mergeDialog}
          <Button size="sm" variant="outline" onClick={openPr}>
            <GitPullRequest /> Open PR
          </Button>
          {item.pr && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => item.pr && platform.openExternal(item.pr.url)}
            >
              <ExternalLink /> GitHub
            </Button>
          )}
        </>
      );
    }
    case "run_failed":
      return <RunFailedActions item={item} busy={busy} dismissButton={dismissButton} />;
    case "cleanup_failed":
      return (
        <>
          <Button size="sm" onClick={() => removeAgain.mutate(false)} disabled={busy}>
            <RotateCcw /> {removeAgain.isPending ? "Removing…" : "Try again"}
          </Button>
          {dismissButton}
        </>
      );
    case "spot_check":
      // The factory's merges set aside for a person's look: the factory panel lists them, and
      // the page opens scrolled to that list.
      return (
        <>
          {item.projectId && (
            <Button
              size="sm"
              onClick={() =>
                void navigate({
                  to: "/projects/$projectId",
                  params: { projectId: item.projectId as string },
                  search: { tab: "factory" },
                  hash: SPOT_CHECKS_ANCHOR,
                })
              }
            >
              <Eye /> Open spot-checks
            </Button>
          )}
          {dismissButton}
        </>
      );
    case "setup_change":
      return (
        <>
          <Button size="sm" onClick={() => allowSetup.mutate()} disabled={busy}>
            <Play /> {allowSetup.isPending ? "Allowing…" : "Run them"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => dismiss.mutate()} disabled={busy}>
            Don't run
          </Button>
        </>
      );
    // A gate that fails on the default branch, or a guard that can't check it: the factory
    // closes these itself once they no longer hold. Dismissing the second lets builds start again.
    case "gate_guard":
      return dismissButton;
    // A session that stopped with checks still failing: open it to send it on or fix it.
    // CodeFactory closes the item once the session's checks run again.
    case "checks_stopped":
      return (
        <>
          {item.sessionId && (
            <Button
              size="sm"
              onClick={() =>
                void navigate({
                  to: "/sessions/$sessionId",
                  params: { sessionId: item.sessionId as string },
                })
              }
            >
              <Eye /> Open session
            </Button>
          )}
          {dismissButton}
        </>
      );
    case "automation_result":
    case "message":
      return dismissButton;
    default:
      return null;
  }
}
