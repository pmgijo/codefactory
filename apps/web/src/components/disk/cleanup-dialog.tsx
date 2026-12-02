import type { CleanupCandidate, DiskStatus } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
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
import { formatBytes } from "@/lib/format";
import { useSnapshotData } from "@/lib/queries";
import { useDiskCleanup } from "./api";

function why(c: CleanupCandidate): string {
  if (c.reason === "pr_merged") return `PR #${c.prNumber} merged`;
  if (c.reason === "pr_closed") return `PR #${c.prNumber} closed`;
  return `Idle ${c.idleDays} ${c.idleDays === 1 ? "day" : "days"}`;
}

/**
 * The review before a cleanup: every finished worktree, ticked, with why it is finished and its
 * size. Removing one is the Archive button's removal, so uncommitted changes keep it.
 */
export function CleanupDialog({
  status,
  open,
  onOpenChange,
}: {
  status: DiskStatus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const projects = useSnapshotData((s) => s.projects, []);
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? "Project";
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const chosen = status.candidates.filter((c) => !unticked.has(c.sessionId));
  const chosenBytes = chosen.reduce((n, c) => n + (c.sizeBytes ?? 0), 0);
  const cleanup = useDiskCleanup();
  const toggle = (id: string, on: boolean) => {
    const next = new Set(unticked);
    if (on) next.delete(id);
    else next.add(id);
    setUnticked(next);
  };
  const run = () =>
    cleanup.mutate(
      chosen.map((c) => c.sessionId),
      {
        onSuccess: (result) => {
          onOpenChange(false);
          const removed = result.removed.length;
          const freed = result.freedBytes > 0 ? `, ${formatBytes(result.freedBytes)} freed` : "";
          const headline = `Removed ${removed} ${removed === 1 ? "worktree" : "worktrees"}${freed}`;
          if (result.kept.length === 0) toast.success(headline);
          else
            toast.warning(headline, {
              description: `${result.kept.length} kept: ${result.kept.map((k) => k.reason).join("; ")}`,
            });
        },
        onError: (error) => toast.error("The cleanup failed", { description: error.message }),
      },
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* One column that never grows past the dialog, and the list scrolls between the header and
          the buttons, so the buttons stay in view however long the titles or the list. */}
      <DialogContent className="max-h-[85vh] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Clean up finished worktrees</DialogTitle>
          <DialogDescription>
            Their branches stay, so nothing pushed is lost; a worktree with uncommitted changes is
            kept. Messaging a session again brings its worktree back.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="min-h-0 min-w-0 overflow-y-auto rounded-lg border border-border">
          <legend className="sr-only">Finished worktrees</legend>
          {status.candidates.map((c) => (
            <label
              key={c.sessionId}
              className="flex min-w-0 cursor-pointer items-start gap-3 border-b border-border px-3 py-2 text-[13px] last:border-b-0 hover:bg-accent/40"
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={!unticked.has(c.sessionId)}
                onChange={(e) => toggle(c.sessionId, e.target.checked)}
              />
              <span className="min-w-0 flex-1">
                <Link
                  to="/sessions/$sessionId"
                  params={{ sessionId: c.sessionId }}
                  className="line-clamp-2 [overflow-wrap:anywhere] hover:underline"
                  title={c.title}
                  onClick={() => onOpenChange(false)}
                >
                  {c.title}
                </Link>
                <span className="block truncate text-2xs text-muted-foreground">
                  {projectName(c.projectId)} · {why(c)}
                </span>
              </span>
              <span className="mt-0.5 shrink-0 text-2xs text-muted-foreground tabular-nums">
                {c.sizeBytes === null ? "measuring…" : formatBytes(c.sizeBytes)}
              </span>
            </label>
          ))}
        </fieldset>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={run} disabled={chosen.length === 0 || cleanup.isPending}>
            {cleanup.isPending
              ? "Cleaning up…"
              : `Clean up ${chosen.length}${chosenBytes > 0 ? ` · ${formatBytes(chosenBytes)}` : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
