import type { Session } from "@codefactory/contracts";
import { useMutation } from "@tanstack/react-query";
import { Archive, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import {
  type BulkPick,
  bulkArchiveSummary,
  IDLE_DAYS,
  matchesPick,
  runBulkArchive,
} from "@/lib/bulk-archive";

const picks: Array<{ pick: BulkPick; label: string; help: string }> = [
  {
    pick: "finished",
    label: "Finished",
    help: "Pull request merged or closed, or the session completed, stopped or failed",
  },
  { pick: "idle", label: `Idle ${IDLE_DAYS}+ days`, help: `No activity for ${IDLE_DAYS} days` },
  { pick: "all", label: "All", help: "Every session that isn't working or waiting on you" },
];

/**
 * The Sessions tab's bulk archive bar (§9): quick picks that fill the selection, then one
 * confirmed Archive that archives each selected session as its Archive button does, a couple at
 * a time, with progress, a summary and Undo in one toast.
 */
export function BulkArchiveBar({
  sessions,
  selected,
  onSelect,
  onDone,
}: {
  sessions: Session[];
  selected: ReadonlySet<string>;
  onSelect: (ids: Set<string>) => void;
  onDone: () => void;
}) {
  const client = useClient();
  const [confirming, setConfirming] = useState(false);
  const now = Date.now();
  const counts = Object.fromEntries(
    picks.map(({ pick }) => [pick, sessions.filter((s) => matchesPick(s, pick, now)).length]),
  ) as Record<BulkPick, number>;

  const undo = (ids: string[]) => {
    const id = toast.loading(`Restoring ${ids.length} sessions…`);
    void Promise.allSettled(ids.map((s) => client.unarchiveSession(s))).then((results) => {
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) toast.warning(`${failed} sessions couldn't be restored`, { id });
      else toast.success(`Restored ${ids.length} sessions`, { id });
    });
  };

  const archive = useMutation({
    mutationFn: async (ids: string[]) => {
      const id = toast.loading(`Archiving 0 of ${ids.length} sessions…`);
      const result = await runBulkArchive(ids, (s) => client.archiveSession(s), {
        onProgress: (done, total) =>
          toast.loading(`Archiving ${done} of ${total} sessions…`, { id }),
      });
      return { id, result };
    },
    onSuccess: ({ id, result }) => {
      const archived = [...result.archived, ...result.keptWorktree];
      const description = result.failed[0]
        ? `First failure: ${result.failed[0].message}`
        : undefined;
      const notify = result.failed.length ? toast.warning : toast.success;
      notify(bulkArchiveSummary(result), {
        id,
        description,
        action: archived.length ? { label: "Undo", onClick: () => undo(archived) } : undefined,
        duration: 15_000,
      });
      onDone();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const pick = (p: BulkPick) =>
    onSelect(new Set(sessions.filter((s) => matchesPick(s, p, now)).map((s) => s.id)));
  const n = selected.size;

  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-2xs">
      <span className="text-muted-foreground">Select:</span>
      {picks.map(({ pick: p, label, help }) => (
        <Button
          key={p}
          size="xs"
          variant="ghost"
          title={help}
          disabled={counts[p] === 0}
          onClick={() => pick(p)}
        >
          {label} · {counts[p]}
        </Button>
      ))}
      <Button size="xs" variant="ghost" disabled={n === 0} onClick={() => onSelect(new Set())}>
        None
      </Button>
      <span className="ml-auto text-muted-foreground tabular-nums" aria-live="polite">
        {n} selected
      </span>
      <Button size="xs" variant="outline" onClick={onDone} disabled={archive.isPending}>
        Cancel
      </Button>
      <Button size="xs" disabled={n === 0 || archive.isPending} onClick={() => setConfirming(true)}>
        {archive.isPending ? <Loader2 className="animate-spin" /> : <Archive />}
        Archive {n || ""}
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Archive {n} session{n === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Each one is archived as its Archive button does: its worktree is removed, unless it
              has uncommitted changes, which keep it. Branches, checkpoints and transcripts stay,
              and you can unarchive any of them later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => archive.mutate([...selected])}>
              Archive {n}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
