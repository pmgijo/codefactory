import type { ContextDraft } from "@codefactory/contracts";
import { SectionLabel } from "@/components/common/bits";
import { cn } from "@/lib/utils";

/** Drafts waiting for review (§12.7), above the library: nothing here has reached an agent. */
export function ContextDraftList({
  drafts,
  selected,
  onSelect,
}: {
  drafts: ContextDraft[];
  selected: string | null;
  onSelect: (slug: string) => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <section
      className="shrink-0 border-b border-border bg-status-waiting/[0.04] p-2"
      aria-label="Drafts to review"
      data-testid="context-drafts"
    >
      <SectionLabel className="mb-1 flex items-center px-2 text-status-waiting">
        To review
        <span className="ml-auto tabular-nums">{drafts.length}</span>
      </SectionLabel>
      <div className="max-h-56 overflow-y-auto scroll-thin">
        {drafts.map((d) => (
          <button
            key={d.slug}
            type="button"
            onClick={() => onSelect(d.slug)}
            aria-current={selected === d.slug}
            data-testid="context-draft-row"
            className={cn(
              "flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-accent/40",
              selected === d.slug && "bg-accent text-foreground",
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[13px] font-medium">{d.meta.title}</span>
              {d.check?.verdict === "fail" && (
                <span className="shrink-0 rounded bg-status-failed/12 px-1 py-px text-3xs text-status-failed">
                  check failed
                </span>
              )}
              {d.replaces && (
                <span className="shrink-0 rounded bg-muted px-1 py-px text-3xs text-muted-foreground">
                  update
                </span>
              )}
            </span>
            <span className="truncate font-mono text-3xs text-muted-foreground">{d.slug}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
