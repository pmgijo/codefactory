import { HardDrive } from "lucide-react";
import { useState } from "react";
import { useDiskStatus } from "@/components/disk/api";
import { CleanupDialog } from "@/components/disk/cleanup-dialog";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { safeLocalStorage } from "@/lib/safe-storage";

const SNOOZE_KEY = "codefactory.disk.snoozedUntil";
const SNOOZE_MS = 24 * 60 * 60 * 1000;

function snoozed(): boolean {
  return Number(safeLocalStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now();
}

/**
 * Home's low-disk proposal (§9): when free space where the worktrees live is under the settings'
 * threshold and there are finished worktrees, it says how much is free and how much they hold,
 * and opens the review. "Not now" hides it for a day in this browser.
 */
export function LowDisk() {
  const { data } = useDiskStatus();
  const [hidden, setHidden] = useState(snoozed);
  const [open, setOpen] = useState(false);
  if (!data || !data.low || data.candidates.length === 0 || (hidden && !open)) return null;
  const n = data.candidates.length;
  const held = data.candidatesBytes > 0 ? `, holding ${formatBytes(data.candidatesBytes)}` : "";
  return (
    <section
      aria-label="Low disk space"
      data-testid="home-low-disk"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-status-waiting/50 bg-status-waiting/10 px-4 py-3"
    >
      <HardDrive className="size-4 shrink-0 text-status-waiting" />
      <div className="min-w-0 flex-1 text-[13px]">
        <p className="font-medium">Disk space is low: {formatBytes(data.freeBytes)} free</p>
        <p className="text-2xs text-muted-foreground">
          {n} finished {n === 1 ? "worktree" : "worktrees"}
          {held}
          {data.measuring ? " so far" : ""} can be cleaned up.
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            safeLocalStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
            setHidden(true);
          }}
        >
          Not now
        </Button>
        <Button size="sm" onClick={() => setOpen(true)}>
          Review
        </Button>
      </div>
      <CleanupDialog status={data} open={open} onOpenChange={setOpen} />
    </section>
  );
}
