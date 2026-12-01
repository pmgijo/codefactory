import type { GateTrailStep, Session } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Check, Minus, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ageShort, duration, plural } from "@/lib/format";
import { type GateChip, gateChips } from "@/lib/rail-steps";
import { cn } from "@/lib/utils";
import { CardFrame, type CardProps } from "./card-frame";
import { GateResultView, SessionGatesDetail } from "./session-gates-detail";
import { MergeCard, ReviewCard, reviewTook } from "./step-cards-review";
import type { SessionRail } from "./use-session-rail";

/**
 * What a step holds, as a small card under its name in the GitHub panel's stepper (gated flows
 * §16.5): the gates as chips, the review's verdict, what merging needs, the question waiting for
 * you, and what the work changed. Only what is recorded; a part with nothing behind it is left
 * out rather than guessed.
 */

const CHIP_ICON = {
  passed: <Check className="size-3 text-status-done" strokeWidth={3} />,
  failed: <X className="size-3 text-status-failed" strokeWidth={3} />,
  pending: <Minus className="size-3 text-muted-foreground" strokeWidth={3} />,
};

function Chip({ chip, session, rail }: { chip: GateChip; session: Session; rail: SessionRail }) {
  const said = chip.status === "pending" ? "not run yet" : chip.status;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`${chip.name}: ${said}${chip.durationMs !== null ? `, ${duration(chip.durationMs)}` : ""}. Show its output`}
        data-testid="gate-chip"
        data-status={chip.status}
        className={cn(
          "inline-flex h-6 items-center gap-1 rounded-full border px-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          chip.status === "failed"
            ? "border-status-failed/40 bg-status-failed/[0.06]"
            : "border-border bg-background",
        )}
      >
        <span className="max-w-32 truncate font-medium">{chip.name}</span>
        {CHIP_ICON[chip.status]}
        {chip.durationMs !== null && (
          <span className="tabular-nums text-muted-foreground">{duration(chip.durationMs)}</span>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[70vh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto scroll-thin p-3 text-2xs"
      >
        {chip.result ? (
          <GateResultView result={chip.result} />
        ) : (
          <SessionGatesDetail session={session} gates={rail.gates} />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The gates' total time and when they last ran, from the results that record them. */
function gatesTiming(chips: GateChip[], now: number): string | null {
  const recorded = chips.filter((c) => c.durationMs !== null);
  const total = recorded.reduce((n, c) => n + (c.durationMs ?? 0), 0);
  const last = chips
    .map((c) => c.result?.at)
    .filter((at): at is string => Boolean(at))
    .sort()
    .at(-1);
  const parts = [
    recorded.length > 0 ? `took ${duration(total)}` : null,
    last ? `ran ${ageShort(last, now)} ago` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function GatesCard({ session, rail, now }: CardProps) {
  const chips = gateChips(rail.gates, session.checks);
  if (chips.length === 0) return null;
  const timing = gatesTiming(chips, now);
  return (
    <CardFrame testId="gates-card">
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <Chip key={c.name} chip={c} session={session} rail={rail} />
        ))}
      </div>
      {timing && <p className="text-muted-foreground tabular-nums">{timing}</p>}
    </CardFrame>
  );
}

function ClarifyCard({ session, rail, now }: CardProps) {
  const question = rail.questions[0];
  if (!question) return null;
  return (
    <CardFrame testId="clarify-card">
      <p className="line-clamp-3 text-[12px] text-foreground" title={question.title}>
        {question.title}
      </p>
      <div className="flex items-center justify-between gap-2">
        <span className="text-status-waiting tabular-nums">
          waiting on you · {ageShort(question.createdAt, now)}
        </span>
        <Button size="xs" asChild>
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: session.id }}
            search={question.itemId ? { item: question.itemId } : {}}
          >
            Answer
          </Link>
        </Button>
      </div>
    </CardFrame>
  );
}

function ImplementCard({ rail }: CardProps) {
  const pr = rail.pr;
  if (!pr) return null;
  // GitHub lists a pull request's latest commits; none listed says nothing about the count.
  const parts = [
    ...(pr.commits.length > 0 ? [plural(pr.commits.length, "commit")] : []),
    plural(pr.changedFiles, "file"),
  ];
  return (
    <CardFrame testId="implement-card">
      <p className="text-muted-foreground tabular-nums">
        {parts.join(" · ")} · <span className="text-status-done">+{pr.additions}</span>{" "}
        <span className="text-status-failed">−{pr.deletions}</span>
      </p>
    </CardFrame>
  );
}

/** The card for a step of a session's work, or nothing when nothing is recorded behind it. */
export function SessionStepCard(props: CardProps): ReactNode {
  switch (props.step.step) {
    case "clarify":
      return <ClarifyCard {...props} />;
    case "implement":
      return <ImplementCard {...props} />;
    case "gates":
      return <GatesCard {...props} />;
    case "review":
      return <ReviewCard {...props} />;
    case "merge":
      return <MergeCard {...props} />;
    default:
      return null;
  }
}

/** A folded step's line: "Gates ✓ 3/3 · took 41s", "Review ✓ took 6m". */
export function sessionStepSummary(
  step: GateTrailStep,
  session: Session,
  rail: SessionRail,
): string | null {
  if (step.state === "skipped") return step.detail ?? "Skipped";
  if (step.step === "gates") {
    const chips = gateChips(rail.gates, session.checks);
    if (chips.length === 0) return null;
    const passed = chips.filter((c) => c.status === "passed").length;
    const recorded = chips.filter((c) => c.durationMs !== null);
    const took = recorded.reduce((n, c) => n + (c.durationMs ?? 0), 0);
    return `${passed}/${chips.length}${recorded.length > 0 ? ` · took ${duration(took)}` : ""}`;
  }
  if (step.step === "review") return reviewTook(rail);
  if (step.step === "implement" && rail.pr) {
    const commits = rail.pr.commits.length;
    const files = plural(rail.pr.changedFiles, "file");
    return commits > 0 ? `${plural(commits, "commit")} · ${files}` : files;
  }
  return step.detail;
}
