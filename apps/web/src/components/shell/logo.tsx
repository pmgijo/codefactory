import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * The CodeFactory mark: an amber hex nut, lit from above, with a prompt chevron in its hole. Keep
 * the shapes in step with public/favicon.svg and the icon script (apps/web/scripts/make-pwa-icons.mjs).
 */
export const MARK_NUT = "M29.2 16 22.6 27.43H9.4L2.8 16 9.4 4.57h13.2Z";
export const MARK_CHEVRON = "M14.1 12.6 17.5 16l-3.4 3.4";

export function Logo({ className }: { className?: string }) {
  // Each instance needs its own gradient id, as several logos can be on the page at once. React's
  // ids hold characters that are awkward inside url(#…), so keep letters and digits only.
  const gradient = `logo-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg viewBox="0 0 32 32" className={cn("shrink-0", className)} aria-hidden="true">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fcc23a" />
          <stop offset="1" stopColor="#e48a06" />
        </linearGradient>
      </defs>
      <path
        d={MARK_NUT}
        fill={`url(#${gradient})`}
        stroke={`url(#${gradient})`}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="7.4" fill="#0f1115" />
      <path
        d={MARK_CHEVRON}
        fill="none"
        stroke="#fbbf24"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
