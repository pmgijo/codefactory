import type { SessionResult } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Check, CircleDashed, X } from "lucide-react";
import { ProviderMark } from "@/components/common/bits";
import { ageShort, duration } from "@/lib/format";
import { mergeChecklist } from "@/lib/rail-steps";
import { cn } from "@/lib/utils";
import { CardFrame, type CardProps } from "./card-frame";
import type { SessionRail } from "./use-session-rail";

/**
 * The Review and Merge cards of a session's stepper (gated flows §16.5). The review reads the
 * reviewer's session (its provider, model, status and what it reported with `finish`) and the
 * pull request's reviews on GitHub; the merge reads the pull request and the trail.
 */

const OUTCOME: Record<SessionResult["outcome"], { word: string; className: string }> = {
  success: { word: "Approved", className: "text-status-done" },
  partial: { word: "Changes requested", className: "text-status-waiting" },
  failed: { word: "Failed", className: "text-status-failed" },
  blocked: { word: "Blocked", className: "text-status-failed" },
};

/** How long the reviewer took (or ran, when it stopped), from its start to its report or end. */
export function reviewTook(rail: SessionRail): string | null {
  const r = rail.reviewer;
  const end = r?.result?.at ?? r?.endedAt ?? null;
  if (!r || !end || rail.hold) return null;
  // A reviewer that stopped without a verdict ran for that long; it didn't finish.
  const verb = r.result ? "took" : "ran";
  return `${verb} ${duration(Math.max(0, Date.parse(end) - Date.parse(r.createdAt)))}`;
}

export function ReviewCard({ rail, now }: CardProps) {
  const r = rail.reviewer;
  const human = rail.pr?.reviews.filter((x) => x.state !== "pending").at(-1) ?? null;
  if (!r && !human) return null;
  const outcome = r?.result ? OUTCOME[r.result.outcome] : null;
  const stopped = r && !r.result && (r.status === "stopped" || r.status === "failed");
  return (
    <CardFrame testId="review-card">
      {r && (
        <div className="flex min-w-0 items-center gap-1.5">
          <ProviderMark provider={r.provider} className="size-3 shrink-0" />
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: r.id }}
            className="truncate text-primary hover:underline"
            title="Open the reviewer's session"
          >
            {[r.provider, r.model].filter(Boolean).join(" · ")}
          </Link>
          <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
            {rail.hold
              ? `reviewing · ${ageShort(rail.hold.startedAt, now)}`
              : (reviewTook(rail) ?? null)}
          </span>
        </div>
      )}
      {outcome && r?.result && (
        <p className="min-w-0" data-testid="review-verdict">
          <span className={cn("font-medium", outcome.className)}>{outcome.word}</span>
          <span className="text-muted-foreground"> · </span>
          <span className="line-clamp-2" title={r.result.summary}>
            {r.result.summary}
          </span>
        </p>
      )}
      {stopped && (
        <p className="text-status-failed" data-testid="review-verdict">
          Stopped before a verdict
        </p>
      )}
      {human && (
        <p className="text-muted-foreground">
          On GitHub: {human.author ?? "someone"}{" "}
          {human.state === "approved"
            ? "approved"
            : human.state === "changes_requested"
              ? "requested changes"
              : "commented"}
          {human.submittedAt ? ` · ${ageShort(human.submittedAt, now)} ago` : ""}
        </p>
      )}
    </CardFrame>
  );
}

const TICK = {
  yes: <Check className="size-3 text-status-done" strokeWidth={3} aria-hidden />,
  no: <X className="size-3 text-status-failed" strokeWidth={3} aria-hidden />,
  unknown: <CircleDashed className="size-3 text-muted-foreground" aria-hidden />,
};

export function MergeCard({ rail }: CardProps) {
  const pr = rail.pr;
  if (!pr || pr.state === "merged" || pr.state === "closed") return null;
  const state = (id: string) => rail.trail.find((s) => s.step === id)?.state ?? null;
  const list = mergeChecklist({
    ci: pr.checks.state,
    mergeable: pr.mergeable,
    reviewDecision: pr.reviewDecision,
    gates: state("gates"),
    review: state("review"),
  });
  return (
    <CardFrame testId="merge-card">
      <ul className="space-y-1" aria-label="What merging needs">
        {list.map((c) => (
          <li
            key={c.id}
            className="flex items-center gap-1.5"
            data-testid="merge-check"
            data-ok={c.ok === null ? "unknown" : String(c.ok)}
          >
            {c.ok === null ? TICK.unknown : c.ok ? TICK.yes : TICK.no}
            <span className="font-medium">{c.label}</span>
            <span
              className={cn(
                "truncate",
                c.ok === false ? "text-status-failed" : "text-muted-foreground",
              )}
            >
              {c.detail}
            </span>
            <span className="sr-only">
              {c.ok === null ? "(not known yet)" : c.ok ? "(done)" : "(missing)"}
            </span>
          </li>
        ))}
      </ul>
    </CardFrame>
  );
}
