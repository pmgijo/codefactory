import { Link, type LinkProps, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const rowBase =
  "group/row relative flex h-7 pointer-coarse:h-10 w-full min-w-0 items-center gap-2 rounded-[5px] px-2 text-[13px] text-sidebar-foreground/85 outline-none transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring";
export const rowActive = "bg-sidebar-accent font-medium text-sidebar-accent-foreground";

/**
 * The rows under a project (Assistant, sessions, automations, archived): a guide line drawn under the
 * project's chevron, with the rows a little to its right.
 */
export const childGroup = "ml-3.5 flex flex-col gap-px border-l border-sidebar-foreground/15 pl-1";
/**
 * A row inside `childGroup`: its icon sits past the project tile, and the selected-row accent
 * bar lands on the guide line.
 */
export const childRow = "pl-5 before:-left-[6px]";
/**
 * One branch of the sidebar's project tree: a line runs down from the project's tile and turns
 * into the branch's first row. The last branch ends the line.
 */
export const treeBranch =
  "relative ml-[18px] pt-1 pb-1 pl-3 last:pb-0 before:absolute before:top-0 before:left-0 before:h-[18px] pointer-coarse:before:h-6 before:w-2.5 before:border-b before:border-sidebar-foreground/35 last:before:rounded-bl-md last:before:border-l not-last:after:absolute not-last:after:inset-y-0 not-last:after:left-0 not-last:after:border-l not-last:after:border-sidebar-foreground/35";
/** The pages under an area of that tree: the area's own line, drawn under its mark. */
export const areaGroup =
  "ml-[11px] flex flex-col gap-px border-l border-sidebar-foreground/15 pl-1";
/** A nested group inside a child row's group (automation items): its guide sits under the icon. */
export const grandchildGroup =
  "ml-6.5 flex flex-col gap-px border-l border-sidebar-foreground/15 pl-1";

/** True when `href` is the current path. */
export function useIsActive(href: string, exact = true): boolean {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return exact ? pathname === href : pathname.startsWith(href);
}

/** A sidebar row that links somewhere, with the selected-row accent bar. */
export function NavRow({
  href,
  link,
  children,
  className,
  exact = true,
  title,
}: {
  href: string;
  link: LinkProps;
  children: ReactNode;
  className?: string;
  exact?: boolean;
  title?: string;
}) {
  const active = useIsActive(href, exact);
  return (
    <Link {...link} title={title} className={cn(rowBase, active && rowActive, className)}>
      {children}
    </Link>
  );
}
