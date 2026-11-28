import { Bot, Coins, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { StateMarker } from "@/components/factory-view/view-card";
import { ageShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type ImportCard, spendText, spendTitle } from "./board";

/** A small rounded label on a card: a revise round, the check's result, the cost. */
function Pill({
  tone,
  title,
  testId,
  children,
}: {
  tone?: "person" | "failed" | "done";
  title?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={title}
      data-testid={testId}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 text-[10px] leading-4",
        tone === "person" && "border-status-waiting/40 text-status-waiting",
        tone === "failed" && "border-status-failed/40 text-status-failed",
        tone === "done" && "border-status-done/40 text-status-done",
        !tone && "border-border text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/** The check's result on a card: passed, or failed with how many findings. */
export function CheckPill({ card }: { card: ImportCard }) {
  const check = card.check;
  if (!check) return null;
  const n = check.findings.length;
  if (check.verdict === "pass") {
    return (
      <Pill
        tone="done"
        title="Every rule and value was found in its source pages"
        testId="import-check"
      >
        <ShieldCheck className="size-2.5" aria-hidden /> Passed
      </Pill>
    );
  }
  return (
    <Pill
      tone="failed"
      title={check.findings.map((f) => `${f.kind.replace("_", " ")}: ${f.detail}`).join("\n")}
      testId="import-check"
    >
      <ShieldAlert className="size-2.5" aria-hidden /> Check failed · {n}
    </Pill>
  );
}

/**
 * One card of the import view (§12.7): a topic on the stage it is in, or the collector's or
 * planner's work. It says what it is, which agent has it, what that agent is doing, and what it
 * cost; a click opens its details.
 */
export function ImportCardButton({
  card,
  now,
  onOpen,
  className,
}: {
  card: ImportCard;
  now: number;
  onOpen: (card: ImportCard) => void;
  className?: string;
}) {
  const since = ageShort(card.since, now);
  const round = card.topic?.round ?? 0;
  const spend = card.spend && card.spend.turns > 0 ? card.spend : null;
  const cost = spend ? `, cost ${spendText(spend)}` : "";
  return (
    <button
      type="button"
      onClick={() => onOpen(card)}
      aria-label={`${card.title}, ${card.activity}${cost}`}
      data-testid="import-card"
      data-card={card.id}
      data-state={card.state}
      className={cn(
        "group w-full animate-rise rounded-lg border bg-card px-2.5 py-2 text-left shadow-xs transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        card.state === "person" && "border-status-waiting/50 bg-status-waiting/[0.05]",
        card.state === "failed" && "border-status-failed/50 bg-status-failed/[0.05]",
        card.state !== "person" && card.state !== "failed" && "border-border",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1 overflow-hidden">
        <StateMarker state={card.state} />
        {card.topic && (
          <span className="shrink-0 rounded bg-muted px-1 text-[10px] leading-4 text-muted-foreground">
            {card.topic.action === "update" ? "Update" : "New"}
          </span>
        )}
        <span
          className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums"
          title={`Here since ${new Date(card.since).toLocaleString()}`}
        >
          {since === "now" ? "just now" : since}
        </span>
      </div>
      <div className="mt-1 line-clamp-2 text-[12.5px] leading-snug font-medium">{card.title}</div>
      <div className="truncate font-mono text-3xs text-muted-foreground">{card.detail}</div>
      {(round > 0 || card.check || spend) && (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {round > 0 && (
            <Pill
              tone="person"
              title="Its first draft failed the check and went back to the writer"
            >
              <RotateCcw className="size-2.5" aria-hidden /> Revised
            </Pill>
          )}
          <CheckPill card={card} />
          {spend && (
            <Pill title={spendTitle(spend)} testId="import-card-cost">
              <Coins className="size-2.5" aria-hidden /> {spendText(spend)}
            </Pill>
          )}
        </div>
      )}
      <div className="mt-0.5 truncate text-2xs text-muted-foreground">{card.activity}</div>
      {card.agent && card.state === "running" && (
        <div
          className="mt-0.5 flex min-w-0 items-center gap-1 text-3xs text-muted-foreground/80"
          data-testid="import-card-agent"
        >
          <Bot className="size-2.5 shrink-0" aria-hidden />
          <span className="truncate">{card.agent}</span>
        </div>
      )}
    </button>
  );
}
