import { cn } from "@/lib/utils";

/**
 * The CodeFactory mark: a factory (a chimney and a sawtooth roof) with a terminal prompt, `>_`,
 * cut out of its wall. Keep the path in step with public/favicon.svg and the icon scripts.
 */
const MARK_PATH =
  "M4 27V14L5 13.44V4.5H9V11.19L12 9.5V14L20 9.5V14L28 9.5V27ZM10 17.5H12.2L17 21.25L12.2 25H10L14.8 21.25ZM18.5 23H23.5V25H18.5Z";

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("shrink-0", className)} aria-hidden="true">
      <rect width="32" height="32" rx="8" className="fill-foreground/[0.06]" />
      <path d={MARK_PATH} fillRule="evenodd" className="fill-primary" />
    </svg>
  );
}
