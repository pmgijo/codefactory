import type { ReactNode } from "react";
import { SectionLabel } from "@/components/common/bits";

/** One block of the Overview: its name, how many, a link to all of it, and compact rows. */
export function Section({
  label,
  count,
  more,
  children,
  testId,
}: {
  label: string;
  count?: number;
  more?: ReactNode;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section aria-label={label} className="min-w-0" data-testid={testId}>
      <div className="mb-1.5 flex items-center gap-2 text-2xs text-muted-foreground">
        <SectionLabel>{label}</SectionLabel>
        {count !== undefined && <span className="tabular-nums">{count}</span>}
        {more && <span className="ml-auto shrink-0 [&_a:hover]:text-foreground">{more}</span>}
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {children}
      </ul>
    </section>
  );
}

/** A pull request's title without its commit prefix: "feat(web): split view" is "Split view". */
export function plainPrTitle(title: string): string {
  const text = title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What a row's link looks like: one line, 32 px high, larger under a finger. */
export const rowLink =
  "flex min-h-8 items-center gap-2 px-3 py-1.5 text-xs outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 pointer-coarse:min-h-11";
