import type { WorkItem, WorkSource } from "./work-items";

/**
 * How one column of the Work tab is sorted and filtered (§13): GitHub issues and Jira tasks
 * have different fields, so each column has its own sorts and facets. Facet values come from
 * the items themselves, so a filter never offers something that matches nothing.
 */

export interface SortOption {
  id: string;
  label: string;
}

export const SORTS: Record<WorkSource, SortOption[]> = {
  github: [
    { id: "updated", label: "Recently updated" },
    { id: "newest", label: "Newest" },
    { id: "oldest", label: "Oldest" },
    { id: "comments", label: "Most commented" },
    { id: "number", label: "Number" },
  ],
  jira: [
    { id: "updated", label: "Recently updated" },
    { id: "priority", label: "Priority" },
    { id: "status", label: "Status" },
    { id: "key", label: "Key" },
  ],
};

/** A filter's field: its id, label, and each item's values for it. */
export interface Facet {
  id: string;
  label: string;
  values: (item: WorkItem, me: string | null) => string[];
}

export const UNASSIGNED = "Unassigned";
export const ME = "Me";

export const FACETS: Record<WorkSource, Facet[]> = {
  github: [
    { id: "label", label: "Labels", values: (i) => i.github?.labels ?? [] },
    { id: "author", label: "Author", values: (i) => (i.github?.author ? [i.github.author] : []) },
  ],
  jira: [
    { id: "status", label: "Status", values: (i) => (i.jira ? [i.jira.status] : []) },
    { id: "type", label: "Type", values: (i) => (i.jira?.type ? [i.jira.type] : []) },
    {
      id: "priority",
      label: "Priority",
      values: (i) => (i.jira?.priority ? [i.jira.priority] : []),
    },
    {
      id: "assignee",
      label: "Assignee",
      values: (i, me) => {
        if (!i.jira) return [];
        if (!i.jira.assignee) return [UNASSIGNED];
        return me !== null && i.jira.assigneeId === me ? [ME] : [i.jira.assignee];
      },
    },
  ],
};

export interface ColumnView {
  sort: string;
  /** Chosen values per facet id; an item passes a facet when it has any chosen value. */
  filters: Record<string, string[]>;
}

export const DEFAULT_VIEW: ColumnView = { sort: "updated", filters: {} };

/** How many filter values are chosen, for the Filter button's count. */
export function activeFilters(view: ColumnView): number {
  return Object.values(view.filters).reduce((n, v) => n + v.length, 0);
}

/** Each facet's values across the items, with how many items have each, most common first. */
export function facetCounts(
  source: WorkSource,
  items: readonly WorkItem[],
  me: string | null,
): { facet: Facet; values: { value: string; count: number }[] }[] {
  return FACETS[source]
    .map((facet) => {
      const counts = new Map<string, number>();
      for (const item of items) {
        for (const v of facet.values(item, me)) counts.set(v, (counts.get(v) ?? 0) + 1);
      }
      const values = [...counts]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      return { facet, values };
    })
    .filter((f) => f.values.length > 0);
}

const PRIORITY = ["highest", "blocker", "critical", "high", "medium", "low", "lowest", "trivial"];
const rank = (p: string | null | undefined) => {
  const i = PRIORITY.indexOf((p ?? "").toLowerCase());
  return i === -1 ? PRIORITY.length : i;
};
const STATUS_ORDER: Record<string, number> = { todo: 0, in_progress: 1, done: 2 };
const time = (t: string | null | undefined) => (t ? Date.parse(t) : 0);

function compare(sort: string): (a: WorkItem, b: WorkItem) => number {
  switch (sort) {
    case "newest":
      return (a, b) => time(b.github?.createdAt) - time(a.github?.createdAt);
    case "oldest":
      return (a, b) => time(a.github?.createdAt) - time(b.github?.createdAt);
    case "comments":
      return (a, b) => (b.github?.comments ?? 0) - (a.github?.comments ?? 0);
    case "number":
      return (a, b) => (b.github?.number ?? 0) - (a.github?.number ?? 0);
    case "priority":
      return (a, b) => rank(a.jira?.priority) - rank(b.jira?.priority);
    case "status":
      return (a, b) =>
        (STATUS_ORDER[a.jira?.statusCategory ?? ""] ?? 3) -
          (STATUS_ORDER[b.jira?.statusCategory ?? ""] ?? 3) ||
        (a.jira?.status ?? "").localeCompare(b.jira?.status ?? "");
    case "key":
      return (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true });
    default:
      return (a, b) => time(b.updatedAt) - time(a.updatedAt);
  }
}

/** The column's items, filtered by its chosen facet values and in its sort order. */
export function applyView(
  source: WorkSource,
  items: readonly WorkItem[],
  view: ColumnView,
  me: string | null,
): WorkItem[] {
  const facets = FACETS[source];
  const kept = items.filter((item) =>
    facets.every((facet) => {
      const chosen = view.filters[facet.id] ?? [];
      return chosen.length === 0 || facet.values(item, me).some((v) => chosen.includes(v));
    }),
  );
  const known = SORTS[source].some((s) => s.id === view.sort);
  return kept.sort(compare(known ? view.sort : "updated"));
}
