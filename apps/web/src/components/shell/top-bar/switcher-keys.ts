import type { KeyboardEvent } from "react";

/**
 * The rows arrow keys move through, in screen order: each project's name, then (when it is
 * expanded) its sessions, "Show more" and archived rows.
 */
const ROWS = [
  "[data-nav-row]",
  "[data-switcher-children] > [data-session-id] > a",
  "[data-switcher-children] > button",
  "[data-switcher-children] > a",
].join(", ");

export function switcherRows(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(ROWS)];
}

/**
 * Keys inside the switcher's list, as in a tree: Up and Down move between rows (Up from the
 * first row goes back to the search box), Home and End jump to the ends, Right expands a
 * project or steps into its sessions, and Left collapses it or steps back up to it.
 */
export function onSwitcherKey(
  event: KeyboardEvent<HTMLElement>,
  {
    expanded,
    setExpanded,
    toSearch,
  }: {
    expanded: (projectId: string) => boolean;
    setExpanded: (projectId: string, open: boolean) => void;
    /** Focus the search box; false when there is none. */
    toSearch: () => boolean;
  },
) {
  const target = event.target as HTMLElement;
  // The rename field and the row menus handle their own keys.
  if (target.closest("input, textarea, [role=menu]")) return;
  const rows = switcherRows(event.currentTarget);
  const index = rows.indexOf(target);
  if (index === -1) return;
  const group = target.closest<HTMLElement>("[data-project-id]");
  const projectId = group?.dataset.projectId ?? "";
  const isProject = target.dataset.navRow === "project";
  const focus = (row: HTMLElement | undefined) => {
    if (!row) return;
    event.preventDefault();
    row.focus();
  };

  switch (event.key) {
    case "ArrowDown":
      focus(rows[index + 1]);
      return;
    case "ArrowUp":
      if (index === 0) {
        if (toSearch()) event.preventDefault();
        return;
      }
      focus(rows[index - 1]);
      return;
    case "Home":
      focus(rows[0]);
      return;
    case "End":
      focus(rows.at(-1));
      return;
    case "ArrowRight":
      if (!isProject) return;
      event.preventDefault();
      if (!expanded(projectId)) setExpanded(projectId, true);
      else
        focus(rows[index + 1]?.closest("[data-switcher-children]") ? rows[index + 1] : undefined);
      return;
    case "ArrowLeft":
      event.preventDefault();
      if (isProject) setExpanded(projectId, false);
      else focus(group?.querySelector<HTMLElement>("[data-nav-row]") ?? undefined);
      return;
  }
}
