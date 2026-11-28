import type { Project } from "@codefactory/contracts";
import { useProjectSpend } from "@/components/usage/api";
import { money } from "@/components/usage/format";
import { statusTone } from "@/lib/format";
import { useOpenPrCount } from "@/lib/github-counts";
import { useSnapshotData } from "@/lib/queries";
import { activeSessions } from "@/lib/session-filter";
import { cn } from "@/lib/utils";

function Stat({ value, label, waiting }: { value: string; label: string; waiting?: boolean }) {
  return (
    <div className="px-4 py-3.5">
      <div
        className={cn(
          "text-[22px] leading-tight font-semibold tracking-tight tabular-nums",
          waiting && "text-status-waiting",
        )}
      >
        {value}
      </div>
      <div className="text-2xs text-muted-foreground">{label}</div>
    </div>
  );
}

/**
 * The four numbers a project's Overview opens with: what is working, what needs you, the open
 * pull requests and the month's spend. Each is read from data the page already loads.
 */
export function OverviewStats({ project }: { project: Project }) {
  const sessions = useSnapshotData((s) => activeSessions(s.sessions, project.id), []);
  const spend = useProjectSpend(project.id).data;
  const prs = useOpenPrCount(project.id);
  const working = sessions.filter((s) => statusTone[s.status] === "running").length;
  const waiting = sessions.filter((s) => s.status === "waiting").length;
  return (
    <div
      className="grid grid-cols-2 divide-border rounded-xl border border-border bg-card sm:grid-cols-4 sm:divide-x"
      data-testid="overview-stats"
    >
      <Stat value={String(working)} label="Working" />
      <Stat value={String(waiting)} label="Need you" waiting={waiting > 0} />
      <Stat value={prs === null ? "—" : String(prs)} label="Open pull requests" />
      <Stat value={spend ? money(spend.monthUsd, spend.estimated) : "—"} label="Spent this month" />
    </div>
  );
}
