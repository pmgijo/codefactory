import {
  type GithubPrDetails,
  type MergePrResponse,
  type PrMergeMethod,
  parseGithubPrId,
  type Snapshot,
} from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { ApiRequestError } from "@/lib/api/http";
import { snapshotKey } from "@/lib/queries";

/**
 * A person's merge while the pull request's gates are red or haven't finished (§9): the server
 * refuses with 409 `gates_red` or `gates_unfinished`, and **Merge anyway** asks for a reason,
 * which it records for that head. Shared by the pull request panel and the inbox's Merge.
 */

const MAX_REASON = 500;

/** What the server said stands in the way. */
export interface MergeRefusal {
  code: "gates_red" | "gates_unfinished";
  message: string;
}

const refusalOf = (error: unknown): MergeRefusal | null =>
  error instanceof ApiRequestError &&
  (error.code === "gates_red" || error.code === "gates_unfinished")
    ? { code: error.code, message: error.message }
    : null;

/**
 * Merge a pull request (squash). A refusal for its gates isn't an error toast: it opens the
 * reason dialog (`dialog`), and the person's reason is sent as `allowRedGates`.
 */
export function useGatedMerge(opts: {
  prId: string | null;
  number: number | undefined;
  sha?: string;
  /** How to merge; squash when not given (the repository may allow only some). */
  method?: PrMergeMethod;
  onMerged?: () => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [refusal, setRefusal] = useState<MergeRefusal | null>(null);
  /** GitHub merged it: every Merge button hides now, before the next sync says so. */
  const [merged, setMerged] = useState(false);
  const merge = useMutation({
    mutationFn: async (allow?: { reason: string }): Promise<MergePrResponse> => {
      if (!opts.prId) throw new Error("This item has no pull request");
      const res = await client.github.merge(opts.prId, {
        method: opts.method ?? "squash",
        ...(opts.sha ? { sha: opts.sha } : {}),
        ...(allow ? { allowRedGates: allow } : {}),
      });
      if (!res.merged) throw new Error("GitHub did not merge the pull request");
      return res;
    },
    onSuccess: () => {
      setRefusal(null);
      setMerged(true);
      if (opts.prId) markMerged(queryClient, opts.prId);
      toast.success(`Merged #${opts.number}`);
      void queryClient.invalidateQueries({ queryKey: ["github"] });
      opts.onMerged?.();
    },
    onError: (error) => {
      const refused = refusalOf(error);
      if (refused) return setRefusal(refused);
      setRefusal(null);
      toast.error("Couldn't merge", {
        description: error instanceof Error ? error.message : String(error),
      });
    },
  });
  // An allowance covers the head the person was looking at, so it can only be given where that
  // head is known (the server refuses one that names none).
  const dialog: ReactNode = refusal ? (
    <MergeAnywayDialog
      refusal={refusal}
      canAllow={Boolean(opts.sha)}
      pending={merge.isPending}
      onCancel={() => setRefusal(null)}
      onConfirm={(reason) => merge.mutate({ reason })}
    />
  ) : null;
  return { merge, dialog, refusal, merged };
}

/**
 * Show a pull request GitHub just merged as merged everywhere at once: its details, and the
 * session it belongs to (the rail and its Merge headline read that), without waiting for the
 * next sync. The sync that follows confirms it.
 */
export function markMerged(
  queryClient: ReturnType<typeof useQueryClient>,
  prId: string,
  at: Date = new Date(),
): void {
  const mergedAt = at.toISOString();
  queryClient.setQueryData<GithubPrDetails>(["github", "pr", prId], (pr) =>
    pr ? { ...pr, state: "merged", mergedAt } : pr,
  );
  const ref = parseGithubPrId(prId);
  if (!ref) return;
  queryClient.setQueryData<Snapshot>(snapshotKey, (snap) =>
    snap
      ? {
          ...snap,
          sessions: snap.sessions.map((x) =>
            x.projectId === ref.projectId && x.pr?.number === ref.number
              ? { ...x, pr: { ...x.pr, state: "merged" as const } }
              : x,
          ),
        }
      : snap,
  );
}

/** "Gates are red" or "Gates haven't finished", what stands in the way, and a reason to give. */
export function MergeAnywayDialog({
  refusal,
  canAllow,
  pending,
  onCancel,
  onConfirm,
}: {
  refusal: MergeRefusal;
  /** False where the head isn't known: nothing can be allowed, and it points to the panel. */
  canAllow: boolean;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const red = refusal.code === "gates_red";
  const ready = reason.trim().length > 0;
  const submit = () => ready && !pending && onConfirm(reason.trim());
  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onCancel()}>
      <DialogContent className="sm:max-w-lg" data-testid="merge-anyway-dialog">
        <DialogHeader>
          <DialogTitle>{red ? "Gates are red" : "Gates haven't finished"}</DialogTitle>
          <DialogDescription data-testid="merge-refusal">{refusal.message}</DialogDescription>
        </DialogHeader>
        {!canAllow && (
          <>
            <p className="text-xs text-muted-foreground" data-testid="merge-needs-panel">
              This item doesn't show which commit the gates checked, so it can't merge anyway. Open
              the pull request panel, which shows the commit, and merge from there.
            </p>
            <DialogFooter>
              <Button onClick={onCancel}>Close</Button>
            </DialogFooter>
          </>
        )}
        {canAllow && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="merge-reason">Why merge anyway?</Label>
              <Textarea
                id="merge-reason"
                value={reason}
                maxLength={MAX_REASON}
                rows={3}
                placeholder="Recorded with this pull request's gates, for this commit only"
                disabled={pending}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={onCancel} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={!ready || pending} data-testid="merge-anyway">
                {pending ? "Merging…" : "Merge anyway"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
