import type { InboxItem, InboxItemKind } from "@codefactory/contracts";
import {
  Bell,
  CircleHelp,
  FileCheck,
  GitPullRequest,
  type LucideIcon,
  ShieldQuestion,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/format";
import { useProject } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { InboxEntry, inboxEntryId } from "./inbox-entry";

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
 * One inbox item as a row, on Home, a project's Overview and in the Inbox: what it is, where and
 * when, and a button that opens its answer card underneath, so it is answered in place.
 * `notice` marks one that waits for nothing (quieter); `onDismiss` adds a one-click dismiss.
 */
export function InboxRow({
  item,
  notice = false,
  focused = false,
  onDismiss,
}: {
  item: InboxItem;
  notice?: boolean;
  /** Opened from a toast: shown open and highlighted. */
  focused?: boolean;
  onDismiss?: () => void;
}) {
  const [open, setOpen] = useState(focused);
  const project = useProject(item.projectId);
  const Icon = ICONS[item.kind] ?? (notice ? Bell : CircleHelp);
  const resolved = item.status !== "open";
  useEffect(() => {
    if (focused) setOpen(true);
  }, [focused]);
  const toggle = () => setOpen((v) => !v);
  return (
    <li
      id={inboxEntryId(item.id)}
      data-kind={item.kind}
      data-focused={focused || undefined}
      className={cn(focused && "bg-primary/[0.06] shadow-[inset_2px_0_0] shadow-primary")}
    >
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-md",
              notice
                ? "bg-muted text-muted-foreground"
                : "bg-status-waiting/16 text-status-waiting",
            )}
          >
            <Icon className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block text-xs",
                !open && "truncate",
                notice ? "text-foreground/85" : "font-medium",
              )}
            >
              {item.title}
            </span>
            <span className="block truncate text-2xs text-muted-foreground">
              {project?.name ?? "Global"} · {ago(item.createdAt)}
            </span>
          </span>
        </button>
        {/* One width for every row's action, so the column lines up; the quiet ones sit on the
            card with its light edge, and only Approve is filled. */}
        <Button
          size="sm"
          variant={notice ? "ghost" : item.kind === "approval" ? "default" : "outline"}
          className={cn(
            "w-16 shrink-0 justify-center",
            notice && "text-muted-foreground",
            // In dark the card's edge is too faint to hold a button on the card itself, so it
            // gets a fill a step lighter than the card and the input's edge.
            !notice &&
              item.kind !== "approval" &&
              "border-border bg-card shadow-none dark:border-input dark:bg-muted dark:hover:bg-accent",
          )}
          aria-expanded={open}
          onClick={toggle}
        >
          {open ? "Hide" : resolved ? "Open" : (LABELS[item.kind] ?? "Open")}
        </Button>
        {onDismiss && (
          <Button
            size="icon-sm"
            variant="ghost"
            className="-mr-1.5 shrink-0 text-muted-foreground"
            aria-label={`Clear ${item.title}`}
            title="Dismiss"
            onClick={onDismiss}
          >
            <X />
          </Button>
        )}
      </div>
      {open && (
        <div className="border-t border-border px-3 py-2.5">
          <InboxEntry item={item} />
        </div>
      )}
    </li>
  );
}
