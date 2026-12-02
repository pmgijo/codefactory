import { cn } from "@/lib/utils";

/**
 * The CodeFactory mark: "CF" in dark strokes on an amber coin. Keep the letters in step with
 * public/favicon.svg and the icon scripts (apps/web/scripts/make-pwa-icons.mjs,
 * apps/desktop/scripts/make-icons.mjs).
 */
export const MARK_LETTERS = "M15 11.2A5.2 5.2 0 1 0 15 20.8M18.6 21V11H23.6M18.6 16H22.6";

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("shrink-0", className)} aria-hidden="true">
      <circle cx="16" cy="16" r="15" className="fill-primary" />
      <path
        d={MARK_LETTERS}
        fill="none"
        stroke="#0f1115"
        strokeWidth={2.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
