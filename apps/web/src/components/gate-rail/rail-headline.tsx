import type { Session, Snapshot, UpdateSessionRequest } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useClient } from "@/lib/api";
import { useGatedMerge } from "@/lib/merge-gates";
import { snapshotKey } from "@/lib/queries";
import type { RailHeadline, RailTone } from "@/lib/rail-headline";
import { useSessionActions } from "@/lib/session-actions";
import { cn } from "@/lib/utils";
import { SessionGatesDetail } from "./session-gates-detail";
import type { SessionRail } from "./use-session-rail";

/**
 * The rail's headline (gated flows §16.5): where the work stands in one line, and the one thing
 * to do about it. The words come from `railHeadline`; each action is a control the app already
 * has (the question card, the gates' detail, the review dialog, the gated merge, the Checks
 * switch).
 */

export const TONE_BG: Record<RailTone, string> = {
  done: "bg-status-done",
  running: "bg-status-running",
  waiting: "bg-status-waiting",
  failed: "bg-status-failed",
  muted: "bg-muted-foreground/45",
};

const TONE_TEXT: Record<RailTone, string> = {
  done: "text-foreground",
  running: "text-foreground",
  waiting: "text-status-waiting",
  failed: "text-status-failed",
  muted: "text-muted-foreground",
};

/** The headline's words with a dot in its tone; one line, the full text in its title. */
export function HeadlineText({
  headline,
  className,
}: {
  headline: RailHeadline;
  className?: string;
}) {
  return (
    <p
      className={cn("flex min-w-0 items-center gap-2 text-[13px]", className)}
      data-testid="rail-headline"
      data-tone={headline.tone}
      title={headline.text}
      aria-live="polite"
    >
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          TONE_BG[headline.tone],
          headline.tone === "running" && "motion-safe:animate-pulse",
        )}
      />
      <span className={cn("truncate font-medium", TONE_TEXT[headline.tone])}>{headline.text}</span>
    </p>
  );
}

const ACTION = "shrink-0";

function AnswerAction({ session, rail, label }: ActionProps) {
  const first = rail.questions[0];
  return (
    <Button size="xs" className={ACTION} asChild>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.id }}
        search={first?.itemId ? { item: first.itemId } : {}}
        data-testid="rail-action"
        data-action="answer"
      >
        {label}
      </Link>
    </Button>
  );
}

function FailuresAction({ session, rail, label }: ActionProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="xs"
          variant="outline"
          className={ACTION}
          data-testid="rail-action"
          data-action="show_failures"
        >
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[70vh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto scroll-thin p-3"
      >
        <SessionGatesDetail session={session} gates={rail.gates} />
      </PopoverContent>
    </Popover>
  );
}

function RetryReviewAction({ session, label }: ActionProps) {
  const actions = useSessionActions(session);
  if (!actions.canReview) return null;
  return (
    <Button
      size="xs"
      className={ACTION}
      disabled={actions.reviewBlocked !== null}
      title={actions.reviewBlocked ?? undefined}
      onClick={() => actions.review()}
      data-testid="rail-action"
      data-action="retry_review"
    >
      {label}
    </Button>
  );
}

function MergeAction({ rail, label }: ActionProps) {
  // The gated merge: a refusal for the gates opens "Merge anyway" with its reason.
  const { merge, dialog, merged } = useGatedMerge({
    prId: rail.prId,
    number: rail.pr?.number,
    sha: rail.pr?.headSha ?? undefined,
  });
  // Merged here: the action goes at once; the headline follows with the session's pull request.
  if (merged) return null;
  return (
    <>
      <Button
        size="xs"
        className={ACTION}
        disabled={merge.isPending || !rail.pr}
        onClick={() => merge.mutate(undefined)}
        data-testid="rail-action"
        data-action="merge"
      >
        {merge.isPending ? "Merging…" : label}
      </Button>
      {dialog}
    </>
  );
}

function TurnOnChecksAction({ session, label }: ActionProps) {
  const client = useClient();
  const queryClient = useQueryClient();
  const turnOn = useMutation({
    mutationFn: (patch: UpdateSessionRequest) => client.updateSession(session.id, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData<Snapshot>(snapshotKey, (s) =>
        s ? { ...s, sessions: s.sessions.map((x) => (x.id === updated.id ? updated : x)) } : s,
      );
      toast.success("Keep going until checks pass: on");
    },
    onError: (e) => toast.error("Couldn't turn the checks on", { description: e.message }),
  });
  return (
    <Button
      size="xs"
      variant="outline"
      className={ACTION}
      disabled={turnOn.isPending}
      onClick={() => turnOn.mutate({ untilChecksPass: true })}
      data-testid="rail-action"
      data-action="turn_on_checks"
    >
      {label}
    </Button>
  );
}

interface ActionProps {
  session: Session;
  rail: SessionRail;
  label: string;
}

/** The headline's one action for a session, or nothing. */
export function SessionHeadlineAction({
  session,
  rail,
}: {
  session: Session;
  rail: SessionRail;
}): ReactNode {
  const action = rail.headline.action;
  if (!action) return null;
  const props = { session, rail, label: action.label };
  switch (action.kind) {
    case "answer":
      return <AnswerAction {...props} />;
    case "show_failures":
      return <FailuresAction {...props} />;
    case "retry_review":
      return <RetryReviewAction {...props} />;
    case "merge":
      return <MergeAction {...props} />;
    case "turn_on_checks":
      return <TurnOnChecksAction {...props} />;
  }
}

/** The headline and its action on one line, for the panel and a factory item's page. */
export function SessionHeadline({ session, rail }: { session: Session; rail: SessionRail }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <HeadlineText headline={rail.headline} className="flex-1" />
      <SessionHeadlineAction session={session} rail={rail} />
    </div>
  );
}
