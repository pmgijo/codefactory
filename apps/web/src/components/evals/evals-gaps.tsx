import { type EvalGapState, type EvalRun, type EvalSample, gapCode } from "@codefactory/contracts";
import { Check, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Panel } from "./evals-parts";

const STATE: Record<EvalGapState, { label: string; className: string }> = {
  new: { label: "New", className: "bg-status-failed/15 text-status-failed" },
  still: { label: "Still there", className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  fixed: { label: "Fixed", className: "bg-status-done/15 text-status-done" },
};

const UNSURE_WHY: Record<NonNullable<EvalSample["unsure"]>, string> = {
  "no-code": "No code found",
  "not-settled": "Code can't settle it",
  "no-answer": "No answer",
};

type Mark = (s: EvalSample, mark: "right" | "wrong" | null) => void;

/** One result on one line: what it is about; the step's claim and the check's reason fold out. */
function Row({
  run,
  sample: s,
  tag,
  busy,
  onMark,
  marks = true,
}: {
  run: EvalRun;
  sample: EvalSample;
  tag: { label: string; className: string };
  busy: boolean;
  onMark: Mark;
  marks?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const step = run.checks.find((c) => c.check === s.check)?.label ?? s.check;
  return (
    <li className="group">
      <div className="flex items-center gap-2 px-4 py-1.5">
        <span
          className={cn(
            "w-[74px] shrink-0 rounded px-1.5 py-0.5 text-center text-3xs font-semibold",
            tag.className,
          )}
        >
          {tag.label}
        </span>
        <span className="w-[74px] shrink-0 font-mono text-2xs text-muted-foreground">
          {gapCode(s)}
        </span>
        <span className="w-16 shrink-0 text-2xs text-muted-foreground">{step}</span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-xs hover:text-primary"
        >
          <ChevronRight
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <span className="truncate">{s.subject}</span>
        </button>
        {s.mark && (
          <span className="shrink-0 text-3xs text-muted-foreground">you said {s.mark}</span>
        )}
        {marks && (
          <div className="flex shrink-0 gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
            <Button
              size="xs"
              variant={s.mark === "wrong" ? "secondary" : "ghost"}
              className="h-6 px-1.5 text-2xs"
              disabled={busy}
              title="The step got this wrong"
              onClick={() => onMark(s, s.mark === "wrong" ? null : "wrong")}
            >
              <X /> Wrong
            </Button>
            <Button
              size="xs"
              variant={s.mark === "right" ? "secondary" : "ghost"}
              className="h-6 px-1.5 text-2xs"
              disabled={busy}
              title="The step got this right"
              onClick={() => onMark(s, s.mark === "right" ? null : "right")}
            >
              <Check /> Right
            </Button>
          </div>
        )}
      </div>
      {open && (
        <div className="space-y-0.5 pb-2 pr-4 pl-[190px] text-2xs leading-relaxed text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">It said:</span> {s.claim}
          </p>
          <p>
            <span className="font-medium text-foreground">Check:</span> {s.why}
          </p>
          {s.at && (
            <p>
              <span className="font-medium text-foreground">Found at:</span>{" "}
              <span className="font-mono">{s.at}</span>
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** The wrong results, each a gap with its id: new, still there, or fixed since the run before. */
export function GapsPanel({
  run,
  gaps,
  busy,
  onMark,
}: {
  run: EvalRun;
  gaps: { sample: EvalSample; state: EvalGapState }[];
  busy: boolean;
  onMark: Mark;
}) {
  const open = gaps.filter((g) => g.state !== "fixed").length;
  return (
    <Panel
      title={`Gaps: ${open} open${gaps.length > open ? `, ${gaps.length - open} fixed` : ""}`}
      aside={
        <span className="text-2xs text-muted-foreground">Click one for what it said and why</span>
      }
      testId="evals-gaps"
    >
      {gaps.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          Every result checked was right or unsure.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {gaps.map(({ sample, state }) => (
            <Row
              key={sample.id}
              run={run}
              sample={sample}
              tag={STATE[state]}
              busy={busy}
              onMark={onMark}
              marks={state !== "fixed"}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * What the check couldn't settle, with why. The person's Right or Wrong settles one: it counts in
 * the share right and joins the golden set, checked again on every run after.
 */
export function UnsurePanel({ run, busy, onMark }: { run: EvalRun; busy: boolean; onMark: Mark }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(15);
  const unsure = run.samples.filter((s) => s.verdict === "unsure" && !s.mark);
  const marked = run.samples.filter((s) => s.mark).length;
  if (unsure.length === 0 && marked === 0) return null;
  const noCode = unsure.filter((s) => s.unsure === "no-code").length;
  return (
    <Panel
      testId="evals-unsure"
      title={
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1 hover:text-primary"
        >
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
          Unsure: {unsure.length}
          {noCode > 0 && (
            <span className="font-normal text-muted-foreground">· {noCode} with no code found</span>
          )}
        </button>
      }
      aside={
        <span className="text-2xs text-muted-foreground">
          Your Right or Wrong settles one and adds it to the golden set
          {marked > 0 ? ` · ${marked} marked` : ""}
        </span>
      }
    >
      {open && (
        <ul className="divide-y divide-border">
          {unsure.slice(0, shown).map((s) => (
            <Row
              key={s.id}
              run={run}
              sample={s}
              tag={{
                label: UNSURE_WHY[s.unsure ?? "not-settled"],
                className: "bg-muted text-muted-foreground",
              }}
              busy={busy}
              onMark={onMark}
            />
          ))}
          {unsure.length > shown && (
            <li className="px-4 py-2">
              <button
                type="button"
                onClick={() => setShown(shown + 30)}
                className="text-2xs text-primary hover:underline"
              >
                Show more ({unsure.length - shown} left)
              </button>
            </li>
          )}
        </ul>
      )}
    </Panel>
  );
}
