import type { InboxItem, InboxItemKind } from "@codefactory/contracts";
import {
  CircleHelp,
  FileCheck,
  GitPullRequest,
  type LucideIcon,
  ShieldQuestion,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { InboxEntry } from "@/components/inbox/inbox-entry";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/format";
import { useProject } from "@/lib/queries";
import { cn } from "@/lib/utils";

const ICONS: Partial<Record<InboxItemKind, LucideIcon>> = {
  approval: ShieldQuestion,
  question: CircleHelp,
  spec_approval: FileCheck,
  interview: CircleHelp,
  pr_review: GitPullRequest,
  run_failed: TriangleAlert,
  cleanup_failed: TriangleAlert,
  gate_guard: TriangleAlert,
  checks_stopped: TriangleAlert,
};

const LABELS: Partial<Record<InboxItemKind, string>> = {
  approval: "Approve",
  question: "Answer",
  spec_approval: "Review",
  interview: "Answer",
  setup_change: "Review",
  pr_review: "Review",
  spot_check: "Review",
  triage: "Decide",
  run_failed: "Look",
  checks_stopped: "Look",
};

/**
 * One row of Needs you: an icon tile, the title, where and when, and a button that opens the
 * item's own answer card underneath (the same card the Inbox uses), so it is answered in place.
 */
export function NeedsYouRow({ item }: { item: InboxItem }) {
  const [open, setOpen] = useState(false);
  const project = useProject(item.projectId);
  const Icon = ICONS[item.kind] ?? CircleHelp;
  return (
    <li data-kind={item.kind}>
      <div className="flex items-center gap-3 px-3.5 py-3">
        <span className="flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-status-waiting/16 text-status-waiting">
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{item.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {project?.name ?? "Global"} · {ago(item.createdAt)}
          </span>
        </span>
        {/* One width for every row's action, so the column lines up; the quiet ones sit on the
            card with its light edge, and only Approve is filled. */}
        <Button
          size="sm"
          variant={item.kind === "approval" ? "default" : "outline"}
          className={cn(
            "w-20 shrink-0 justify-center",
            // In dark the card's edge is too faint to hold a button on the card itself, so it
            // gets a fill a step lighter than the card and the input's edge.
            item.kind !== "approval" &&
              "border-border bg-card shadow-none dark:border-input dark:bg-muted dark:hover:bg-accent",
          )}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide" : (LABELS[item.kind] ?? "Open")}
        </Button>
      </div>
      {open && (
        <div className="border-t border-border px-3.5 py-3">
          <InboxEntry item={item} />
        </div>
      )}
    </li>
  );
}
