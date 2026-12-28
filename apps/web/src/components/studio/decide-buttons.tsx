import { Check, X } from "lucide-react";
import type * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Accept and Reject as a quiet pair: the same width, a neutral outline, and only a hint of green
 * or red on hover. Review and the backlog are full of them, so they stay out of the way and
 * leave the accent colour for the one main action on the page.
 */
export function DecideButton({
  kind,
  wide = false,
  size = "xs",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "variant"> & {
  kind: "accept" | "reject";
  /** For "Accept all 12" style labels, so a pair still lines up. */
  wide?: boolean;
}) {
  return (
    <Button
      variant="outline"
      size={size}
      className={cn(
        "justify-center text-muted-foreground",
        size === "sm" ? (wide ? "w-28" : "w-22") : wide ? "w-24" : "w-18",
        kind === "accept"
          ? "hover:border-status-done/60 hover:bg-status-done/10 hover:text-status-done"
          : "hover:border-status-failed/60 hover:bg-status-failed/10 hover:text-status-failed",
        className,
      )}
      {...props}
    >
      {kind === "accept" ? <Check /> : <X />}
      {children ?? (kind === "accept" ? "Accept" : "Reject")}
    </Button>
  );
}

/** What was decided, as a small pill where the buttons were. */
export function DecidedPill({ status }: { status: "accepted" | "rejected" }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-2xs",
        status === "accepted"
          ? "border-status-done/40 bg-status-done/10 text-status-done"
          : "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {status === "accepted" ? <Check className="size-3" /> : <X className="size-3" />}
      {status === "accepted" ? "Accepted" : "Rejected"}
    </span>
  );
}

/**
 * The right-hand actions column of a Review row: the same width and gap on every kind of row
 * (feature, capability, change), so the buttons line up in one column down the page. With
 * `reveal`, the buttons show on hover or keyboard focus (always on touch screens), and keep
 * their space so nothing moves when they appear.
 */
export function DecideActions({
  reveal = false,
  children,
}: {
  reveal?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex w-[12.375rem] shrink-0 items-center justify-end gap-1.5",
        reveal &&
          "opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
      )}
    >
      {children}
    </div>
  );
}
