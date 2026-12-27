import type { ReactNode } from "react";

/** The bar over a Product Studio page: where you are, a short line, and the page's buttons. */
export function StudioHeader({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-5 py-1.5">
      <span className="text-[13px] text-muted-foreground">Product Studio</span>
      <span className="text-muted-foreground/50" aria-hidden="true">
        ›
      </span>
      <h2 className="text-[13px] font-medium">{title}</h2>
      {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
      {children && <div className="ml-auto flex shrink-0 items-center gap-1.5">{children}</div>}
    </div>
  );
}
