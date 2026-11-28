import { type ContextDoc, type ContextPreview, contextFreshness } from "@codefactory/contracts";
import { AlertTriangle, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { SectionLabel } from "@/components/common/bits";
import { ago } from "@/lib/format";
import { INJECT_LABEL } from "./doc-list";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-2xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  );
}

function Chips({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <span className="text-status-waiting">{empty}</span>;
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {items.map((t) => (
        <code key={t} className="rounded bg-muted px-1.5 py-0.5 font-mono text-3xs">
          {t}
        </code>
      ))}
    </span>
  );
}

/**
 * What the server reads from a draft (§12.7): the summary briefs will carry, when the document is
 * sent, and how often it reached agents so far. A draft that isn't a valid document says why.
 */
export function ContextDocPreview({
  preview,
  saved,
}: {
  preview: ContextPreview | undefined;
  /** The document as last saved, for its counters. */
  saved: ContextDoc;
}) {
  if (!preview) return <p className="text-2xs text-muted-foreground">Reading the draft…</p>;
  if (!preview.meta) {
    return (
      <p
        className="flex items-start gap-1.5 rounded-lg border border-status-failed/30 bg-status-failed/[0.06] px-3 py-2 text-2xs text-status-failed"
        role="alert"
        data-testid="context-problem"
      >
        <AlertTriangle className="mt-px size-3.5 shrink-0" />
        <span className="whitespace-pre-wrap">{preview.problem}</span>
      </p>
    );
  }
  const { meta } = preview;
  const freshness = contextFreshness(meta, new Date());
  const matches = meta.inject === "match";
  return (
    <div className="space-y-5" data-testid="context-preview">
      <div>
        <SectionLabel className="mb-2">In a brief</SectionLabel>
        {preview.summary ? (
          <p className="text-[13px] leading-snug">{preview.summary}</p>
        ) : (
          <p className="text-2xs text-status-waiting">
            No summary and no opening paragraph: briefs can only name this document. Add a{" "}
            <code className="font-mono">summary</code>.
          </p>
        )}
        <p className="mt-1.5 text-3xs text-muted-foreground">
          About {preview.summaryTokens} tokens in a brief; {preview.bodyTokens} when an agent reads
          it in full.
        </p>
      </div>
      <div className="space-y-1.5">
        <SectionLabel className="mb-2">When it is sent</SectionLabel>
        <Fact label="Sent">{INJECT_LABEL[meta.inject]}</Fact>
        <Fact label="Keywords">
          <Chips
            items={[...meta.keywords, ...meta.tags]}
            empty={matches ? "None: it will never match" : "None"}
          />
        </Fact>
        <Fact label="Work types">{meta.workTypes.length ? meta.workTypes.join(", ") : "All"}</Fact>
      </div>
      <div className="space-y-1.5">
        <SectionLabel className="mb-2">Keeping it current</SectionLabel>
        <Fact label="Review">
          {freshness === "untracked" ? (
            <span className="text-muted-foreground">Not tracked (no reviewEveryDays)</span>
          ) : freshness === "overdue" ? (
            <span className="text-status-waiting">
              Overdue
              {meta.lastReviewedAt ? `: last ${ago(meta.lastReviewedAt)}` : ": never reviewed"}
            </span>
          ) : (
            `Every ${meta.reviewEveryDays} days, last ${ago(meta.lastReviewedAt ?? "")}`
          )}
        </Fact>
        {meta.sourceUrl && (
          <Fact label="Source">
            <a
              href={meta.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              Open <ExternalLink className="size-3" />
            </a>
          </Fact>
        )}
      </div>
      <div className="space-y-1.5">
        <SectionLabel className="mb-2">Use by agents</SectionLabel>
        <Fact label="In briefs">{saved.stats.timesInjected}×</Fact>
        <Fact label="Read in full">{saved.stats.timesPulled}×</Fact>
        {saved.stats.timesInjected >= 10 && saved.stats.timesPulled === 0 && (
          <p className="text-3xs text-muted-foreground">
            Sent often and never opened: its keywords may be too broad.
          </p>
        )}
      </div>
    </div>
  );
}
