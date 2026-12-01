import type { FactoryScorecard, SwitchedTurn, TierScorecardRow } from "@codefactory/contracts";
import type { ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { firstPassRate, medianMerge, mergeRate, reviseAverage } from "./scorecard";
import {
  anyTierUsed,
  escalations,
  fullPriceShare,
  NO_TIERS,
  stepLabel,
  switchedCost,
  switchedInput,
  tierCostPerMerge,
  tierLabel,
  tierMedianMs,
  turnsCost,
  turnsTitle,
} from "./scorecard-tiers";

/**
 * The scorecard by tier and by step (§15.4, "Measuring"), beside the rows by builder and
 * reviewer: what each tier's turns cost and how the work built on it did, what each step cost
 * and how often it needed the escalation, and the turns whose model was switched.
 */

type Column = { label: string; title: string };

const TIER_COLUMNS: Column[] = [
  { label: "Turns", title: "Turns of the finished work that ran on this tier" },
  { label: "Cost", title: "What those turns cost (each turn counts under its own tier)" },
  { label: "Finished", title: "Finished work whose last implementation turn ran on this tier" },
  { label: "Merged", title: "Merges, and the share of the finished work" },
  { label: "First pass", title: "Merges that needed no revise round" },
  { label: "Revise rounds", title: "Revise rounds per finished item" },
  { label: "Reverted", title: "Merges reverted because CI on the default branch failed" },
  { label: "Cost / merge", title: "What that work cost all told, failures included, per merge" },
  { label: "To merge", title: "Median time from intake to merge" },
];

const STEP_COLUMNS: Column[] = [
  { label: "Turns", title: "Turns CodeFactory started for this step, on the finished work" },
  { label: "Cost", title: "What those turns cost" },
  {
    label: "Escalated",
    title: "Turns that ran once on the next tier up after the round cap, of the turns on a tier",
  },
  { label: "Merged", title: "Merges whose last implementation turn was this step" },
];

/** The tier or step table for the window's data, or why there is none. */
export function TierScorecard({ data, view }: { data: FactoryScorecard; view: "tiers" | "steps" }) {
  const tiers = data.tiers ?? [];
  const steps = data.steps ?? [];
  const switched = data.switched ?? [];
  if (data.finished === 0) {
    return <Empty>No finished factory work in the last {data.days} days.</Empty>;
  }
  if (view === "tiers") {
    return anyTierUsed(tiers) ? <TierTable rows={tiers} /> : <Empty>{NO_TIERS}</Empty>;
  }
  return (
    <div className="space-y-2">
      {steps.length > 0 ? <StepTable rows={steps} /> : <Empty>{NO_TIERS}</Empty>}
      {switched.length > 0 && <SwitchedTurns turns={switched} />}
    </div>
  );
}

function TierTable({ rows }: { rows: TierScorecardRow[] }) {
  return (
    <Table className="text-xs" data-testid="factory-scorecard-tiers">
      <Head first="Tier" columns={TIER_COLUMNS} />
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.tier ?? "none"} data-testid="factory-scorecard-tier-row">
            <TableCell className="py-1.5 font-medium whitespace-nowrap">
              {tierLabel(r.tier)}
            </TableCell>
            <Num title={turnsTitle(r)}>{r.turns}</Num>
            <Num className="font-mono">{turnsCost(r)}</Num>
            <Num>{r.finished}</Num>
            <Num>
              {r.merged} <Muted>{mergeRate(r)}</Muted>
            </Num>
            <Num title={`${r.firstPass} of ${r.merged} merges`}>{firstPassRate(r)}</Num>
            <Num>{reviseAverage(r)}</Num>
            <Num className={cn((r.reverted ?? 0) > 0 && "text-status-failed")}>
              {r.reverted ?? "—"}
            </Num>
            <Num className="font-mono">{tierCostPerMerge(r)}</Num>
            <Num>{medianMerge({ medianMergeMs: tierMedianMs(r) })}</Num>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function StepTable({ rows }: { rows: TierScorecardRow[] }) {
  return (
    <Table className="text-xs" data-testid="factory-scorecard-steps">
      <Head first="Step" columns={STEP_COLUMNS} />
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.step ?? "none"} data-testid="factory-scorecard-step-row">
            <TableCell className="py-1.5 font-medium whitespace-nowrap">
              {stepLabel(r.step)}
            </TableCell>
            <Num title={turnsTitle(r)}>{r.turns}</Num>
            <Num className="font-mono">{turnsCost(r)}</Num>
            <Num className={cn(r.escalated > 0 && "text-status-waiting")}>{escalations(r)}</Num>
            <Num>{r.finished > 0 ? r.merged : "—"}</Num>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function SwitchedTurns({ turns }: { turns: SwitchedTurn[] }) {
  return (
    <div className="space-y-1" data-testid="factory-scorecard-switched">
      <p className="px-1 text-3xs text-muted-foreground">
        {turns.length} switched turn{turns.length === 1 ? "" : "s"} · {fullPriceShare(turns)} of
        their input read at full price. A switch can cost the provider's prompt cache.
      </p>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-border p-1.5">
        {turns.map((t) => (
          <li
            key={`${t.sessionId}:${t.turnId}`}
            className="flex flex-wrap items-baseline gap-x-2 text-3xs"
            data-testid="factory-scorecard-switched-turn"
          >
            <span className="font-medium">{stepLabel(t.step)}</span>
            <span className="text-muted-foreground">
              {tierLabel(t.ranOn)} · {t.model ?? "default model"}
            </span>
            <span className="tabular-nums text-muted-foreground">{switchedInput(t)}</span>
            <span className="ml-auto font-mono tabular-nums">{switchedCost(t)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Head({ first, columns }: { first: string; columns: Column[] }) {
  return (
    <TableHeader>
      <TableRow className="hover:bg-transparent">
        <TableHead className="h-8 text-2xs">{first}</TableHead>
        {columns.map((c) => (
          <TableHead key={c.label} className="h-8 text-right text-2xs" title={c.title}>
            {c.label}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p
      className="py-4 text-center text-3xs text-muted-foreground/70"
      data-testid="factory-scorecard-tiers-empty"
    >
      {children}
    </p>
  );
}

function Num(props: { children: ReactNode; className?: string; title?: string }) {
  return (
    <TableCell
      className={cn("py-1.5 text-right whitespace-nowrap tabular-nums", props.className)}
      title={props.title}
    >
      {props.children}
    </TableCell>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-2xs text-muted-foreground">{children}</span>;
}
