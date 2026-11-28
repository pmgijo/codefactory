import type { ContextPreview } from "@codefactory/contracts";
import { BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import { SectionLabel } from "@/components/common/bits";
import { INJECT_LABEL } from "./doc-list";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

/**
 * What agents will see of the document being written (§12.7): the summary a brief carries, when
 * it is sent and what it costs, as the server reads it from the draft. Changes nothing.
 */
export function NewDocPreview({
  preview,
  keywords,
  hasTitle,
}: {
  preview: ContextPreview | undefined;
  keywords: string[];
  hasTitle: boolean;
}) {
  const meta = preview?.meta ?? null;
  return (
    <aside
      className="space-y-5 rounded-xl border border-border bg-card p-4 lg:sticky lg:top-0"
      data-testid="new-doc-preview"
    >
      <div className="flex items-center gap-2 text-[13px] font-medium">
        <BookOpen className="size-4 text-primary" /> What agents will see
      </div>
      <div>
        <SectionLabel className="mb-2">In a brief</SectionLabel>
        {!hasTitle ? (
          <p className="text-2xs text-muted-foreground">Give it a title to see this.</p>
        ) : preview?.problem ? (
          <p className="text-2xs text-status-failed" role="alert">
            {preview.problem}
          </p>
        ) : preview?.summary ? (
          <>
            <p className="text-[13px] leading-snug" data-testid="new-doc-summary">
              {preview.summary}
            </p>
            <p className="mt-1.5 text-3xs text-muted-foreground">
              About {preview.summaryTokens} tokens in a brief; {preview.bodyTokens} when an agent
              reads it in full.
            </p>
          </>
        ) : (
          <p className="text-2xs text-status-waiting">
            No opening paragraph yet: briefs could only name this document.
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <SectionLabel className="mb-2">When it is sent</SectionLabel>
        <Fact label="Sent">{INJECT_LABEL[meta?.inject ?? "match"]}</Fact>
        <Fact label="Keywords">
          {keywords.length === 0 ? (
            <span className="text-status-waiting">None: it will never match</span>
          ) : (
            <span className="flex flex-wrap justify-end gap-1">
              {keywords.map((k) => (
                <code key={k} className="rounded bg-muted px-1.5 py-0.5 font-mono text-3xs">
                  {k}
                </code>
              ))}
            </span>
          )}
        </Fact>
        <Fact label="Work types">All</Fact>
      </div>
      {keywords[0] && (
        <p className="text-3xs text-muted-foreground">
          Work that mentions <code className="font-mono">{keywords[0]}</code> would carry this
          summary.
        </p>
      )}
    </aside>
  );
}
