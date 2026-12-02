import { HardDrive } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useDiskStatus } from "./api";
import { CleanupDialog } from "./cleanup-dialog";

/**
 * Usage's Disk line (§9): free space where the worktrees live, as a meter of what is used, and
 * the finished worktrees with a way to review and clean them up.
 */
export function DiskUsage() {
  const { data } = useDiskStatus();
  const [open, setOpen] = useState(false);
  if (!data || data.totalBytes === 0) return null;
  const used = 1 - data.freeBytes / data.totalBytes;
  const n = data.candidates.length;
  return (
    <div
      className="space-y-2.5 rounded-xl border border-border bg-card px-4 py-3"
      data-testid="disk-usage"
    >
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <HardDrive className="size-4 text-muted-foreground" />
        <span className="font-medium">{formatBytes(data.freeBytes)} free</span>
        <span className="text-muted-foreground">of {formatBytes(data.totalBytes)}</span>
        {data.low && (
          <span className="rounded-full bg-status-waiting/20 px-1.5 text-3xs font-semibold">
            Low
          </span>
        )}
        <span
          className="ml-auto truncate font-mono text-3xs text-muted-foreground"
          title={data.path}
        >
          {data.path}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full", data.low ? "bg-status-waiting" : "bg-primary")}
          style={{ width: `${Math.round(used * 100)}%` }}
        />
      </div>
      <div className="flex items-center gap-2 text-2xs text-muted-foreground">
        <span>
          {n === 0
            ? "No finished worktrees to clean up."
            : `${n} finished ${n === 1 ? "worktree" : "worktrees"}${data.candidatesBytes > 0 ? ` · ${formatBytes(data.candidatesBytes)}` : ""}${data.measuring ? " so far" : ""}`}
        </span>
        {n > 0 && (
          <Button size="xs" variant="outline" className="ml-auto" onClick={() => setOpen(true)}>
            Review
          </Button>
        )}
      </div>
      {n > 0 && <CleanupDialog status={data} open={open} onOpenChange={setOpen} />}
    </div>
  );
}
