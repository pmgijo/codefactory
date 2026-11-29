/** A control in the top bar: a link, the project switcher or the search box. */
export const barItem =
  "relative flex h-8 pointer-coarse:h-10 shrink-0 items-center gap-2 rounded-md px-2.5 text-[13px] text-sidebar-foreground/80 outline-none transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent";

/** The control of the page you are on. */
export const barItemActive = "bg-sidebar-accent font-medium text-sidebar-accent-foreground";
