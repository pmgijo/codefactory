import { Columns3 } from "lucide-react";
import { StatusDot } from "@/components/common/status-dot";
import type { StripTab } from "@/lib/session-tabs";
import { cn } from "@/lib/utils";
import { TAB_ACTIVE_CLASS, TAB_CLASS } from "./session-tab";

/**
 * The sessions in split view as one open tab on the strip (§13), with each one's status. Each
 * panel carries its own tab, so the strip doesn't show them twice.
 */
export function SplitTab({ tabs }: { tabs: readonly StripTab[] }) {
  const names = tabs.map((t) => t.session.title ?? t.session.purpose).join(" · ");
  return (
    <div
      data-testid="split-tab"
      title={names}
      className={cn(TAB_CLASS, TAB_ACTIVE_CLASS, "shrink-0 gap-1.5 px-2.5")}
    >
      <Columns3 className="size-3.5 shrink-0" />
      <span>Split</span>
      <span className="flex items-center gap-1">
        {tabs.map((t) => (
          <StatusDot key={t.session.id} status={t.session.status} />
        ))}
      </span>
    </div>
  );
}
