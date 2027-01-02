import { type InboxItem, type InboxItemKind, inboxWaitsOnYou } from "@codefactory/contracts";

export type InboxFilter = "all" | "asks" | "reviews" | "problems";

export interface InboxGroup {
  id: InboxItemKind;
  title: string;
  items: InboxItem[];
}

const GROUPS: { id: InboxItemKind; title: string; filter: Exclude<InboxFilter, "all"> }[] = [
  { id: "approval", title: "Approvals", filter: "asks" },
  { id: "question", title: "Questions", filter: "asks" },
  { id: "interview", title: "Questions to answer", filter: "asks" },
  { id: "spec_approval", title: "Specs to approve", filter: "asks" },
  { id: "acceptance", title: "Criteria to confirm", filter: "asks" },
  { id: "plan_revision", title: "Plans to revise", filter: "asks" },
  { id: "setup_change", title: "Setup changes", filter: "asks" },
  { id: "pr_review", title: "Pull requests ready", filter: "reviews" },
  { id: "spot_check", title: "Spot-checks", filter: "reviews" },
  { id: "run_failed", title: "Failed runs", filter: "problems" },
  { id: "checks_stopped", title: "Checks still failing", filter: "problems" },
  { id: "cleanup_failed", title: "Worktrees not removed", filter: "problems" },
  { id: "gate_guard", title: "Gates on the default branch", filter: "problems" },
  { id: "triage", title: "Triage decisions", filter: "asks" },
  { id: "automation_result", title: "Automation results", filter: "reviews" },
  { id: "message", title: "Messages", filter: "reviews" },
];

const priorityRank = { high: 0, normal: 1, low: 2 };

/** The tab an item is under: what waits on the person first, whatever its kind. */
function tabOf(item: InboxItem, group: Exclude<InboxFilter, "all">): Exclude<InboxFilter, "all"> {
  if (inboxWaitsOnYou(item)) return "asks";
  return group === "asks" ? "reviews" : group;
}

/** Open items grouped by kind (asks first), sorted by priority then newest. Empty groups dropped. */
export function groupInbox(items: InboxItem[], filter: InboxFilter = "all"): InboxGroup[] {
  const open = items.filter((i) => i.status === "open");
  return GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    items: open
      .filter((i) => i.kind === g.id && (filter === "all" || tabOf(i, g.filter) === filter))
      .sort(
        (a, b) =>
          priorityRank[a.priority] - priorityRank[b.priority] ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt),
      ),
  })).filter((g) => g.items.length > 0);
}

/**
 * A view's items split for the bulk dismiss (§11.1): the notices it dismisses, and the items that
 * wait on the user (`inboxWaitsOnYou`), which stay. The server applies the same rule.
 */
export function splitForDismiss(items: InboxItem[]): { dismiss: InboxItem[]; stay: InboxItem[] } {
  const dismiss: InboxItem[] = [];
  const stay: InboxItem[] = [];
  for (const item of items) {
    if (item.status !== "open") continue;
    (inboxWaitsOnYou(item) ? stay : dismiss).push(item);
  }
  return { dismiss, stay };
}

/** Count per filter tab. */
export function inboxCounts(items: InboxItem[], conflicts: number): Record<InboxFilter, number> {
  const count = (f: InboxFilter) => groupInbox(items, f).reduce((n, g) => n + g.items.length, 0);
  return {
    all: count("all") + conflicts,
    asks: count("asks") + conflicts,
    reviews: count("reviews"),
    problems: count("problems"),
  };
}
