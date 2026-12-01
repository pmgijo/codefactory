import type { Bot } from "lucide-react";
import { cn } from "@/lib/utils";
import { useComposerStore } from "@/stores/composer";

export interface Suggestion {
  icon: typeof Bot;
  text: string;
}

/**
 * Suggestions that fill the composer and focus it, for an empty chat (the Assistant's page and
 * Chief's dock). Two columns when there is room for them, one when the container is narrow.
 */
export function SuggestionGrid({
  draftKey,
  items,
  className,
}: {
  draftKey: string;
  items: Suggestion[];
  className?: string;
}) {
  const setText = useComposerStore((s) => s.setText);
  const focus = useComposerStore((s) => s.focus);
  return (
    <div className={cn("@container relative mt-8 w-full max-w-2xl", className)}>
      <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2" data-testid="suggestion-grid">
        {items.map((s) => (
          <button
            key={s.text}
            type="button"
            onClick={() => {
              setText(draftKey, s.text);
              focus();
            }}
            className="flex items-center gap-3 rounded-xl border border-border bg-card/60 px-3.5 py-3 text-left text-[13px] text-muted-foreground transition-colors hover:border-primary/30 hover:bg-card hover:text-foreground"
          >
            <s.icon className="size-4 shrink-0 text-primary/80" />
            {s.text}
          </button>
        ))}
      </div>
    </div>
  );
}
