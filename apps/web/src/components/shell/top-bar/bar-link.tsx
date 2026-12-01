import { Link, useRouterState } from "@tanstack/react-router";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { barItem, barItemActive } from "./bar-item";

type AnchorProps = Omit<React.ComponentProps<"a">, "children" | "href">;

/**
 * A top-bar link that shows as the open page when the path is (or, if not exact, starts with)
 * `to`. Other anchor props (a tooltip trigger's handlers and ref) pass through.
 */
export function BarLink({
  to,
  exact = true,
  label,
  children,
  className,
  ...rest
}: AnchorProps & {
  to: "/" | "/inbox" | "/reports";
  exact?: boolean;
  label?: string;
  children: React.ReactNode;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const active = exact ? pathname === to : pathname.startsWith(to);
  return (
    <Link
      {...rest}
      to={to}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={cn(barItem, active && barItemActive, className)}
    >
      {children}
    </Link>
  );
}
