import type { StudioDebateTurn, StudioDoc, StudioScan } from "@codefactory/contracts";
import { ChevronRight, CircleAlert, CircleCheck, CircleX, Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { DEBATER_LABEL, EvidenceChips, usageText } from "./synth-bits";

/**
 * How the panel reached its outcome, one row per topic (the map, then each capability) with what
 * they agreed. Opened, a topic shows the agreement, the lead's draft and each specialist's answer
 * (round 2 too, when concerns went back to who raised them); a specialist opens to their points.
 * Live while a synthesis runs; kept afterwards as that run's history.
 */

const VERDICT = {
  agree: { label: "Agrees", icon: CircleCheck, tone: "text-status-done" },
  concern: { label: "Concern", icon: CircleAlert, tone: "text-status-waiting" },
  object: { label: "Objects", icon: CircleX, tone: "text-status-failed" },
} as const;

function topics(turns: StudioDebateTurn[]): { about: string; turns: StudioDebateTurn[] }[] {
  const out: { about: string; turns: StudioDebateTurn[] }[] = [];
  for (const t of turns) {
    const key = t.capabilityId ?? t.about;
    const found = out.find((x) => (x.turns[0]?.capabilityId ?? x.about) === key);
    if (found) found.turns.push(t);
    else out.push({ about: t.about, turns: [t] });
  }
  return out;
}

/** How long a running turn has been at it, ticking each second. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.round((now - new Date(since).getTime()) / 1_000));
  return (
    <span className="tabular-nums">
      {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
    </span>
  );
}

/** A failed turn: why, and what the agent sent back when it couldn't be read. */
function Failed({ turn }: { turn: StudioDebateTurn }) {
  return (
    <div className="space-y-0.5">
      <p className="text-2xs text-status-failed">{turn.line || "No answer."}</p>
      {turn.raw && (
        <details className="text-2xs text-muted-foreground">
          <summary className="cursor-pointer select-none">What the agent sent back</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded border border-border bg-muted/30 p-1.5 font-mono">
            {turn.raw}
          </pre>
        </details>
      )}
    </div>
  );
}

/** One specialist's answer: the verdict and gist on a row, the points and evidence once opened. */
function Critique({ doc, turn }: { doc: StudioDoc; turn: StudioDebateTurn }) {
  const v = turn.verdict ? VERDICT[turn.verdict] : null;
  return (
    <details className="group border-t border-border" data-testid="studio-critique">
      <summary className="flex cursor-pointer list-none items-start gap-3 py-2 text-xs select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
        <span className="w-40 shrink-0 font-medium">{DEBATER_LABEL[turn.who]}</span>
        <span className="line-clamp-2 min-w-0 flex-1 text-muted-foreground group-open:line-clamp-none group-open:text-foreground">
          {turn.status === "running" ? (
            <>
              {turn.line || "Reading the draft"} · <Elapsed since={turn.at} />
            </>
          ) : turn.status === "failed" ? (
            "Didn't answer; the debate went on"
          ) : (
            turn.line
          )}
        </span>
        <span className="flex h-4 w-20 shrink-0 items-center justify-end gap-1 text-2xs">
          {turn.status === "running" ? (
            <Loader2 className="size-3 animate-spin text-status-running" />
          ) : turn.status === "failed" ? (
            <span className="text-status-failed">No answer</span>
          ) : (
            v && (
              <span className={cn("flex items-center gap-1", v.tone)}>
                <v.icon className="size-3" /> {v.label}
              </span>
            )
          )}
        </span>
        <ChevronRight className="mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
      </summary>
      <div className="space-y-2 pr-6 pb-3 pl-43">
        {turn.status === "failed" && <Failed turn={turn} />}
        {turn.points.length > 0 && (
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {turn.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        <EvidenceChips doc={doc} ids={turn.evidence} max={4} />
      </div>
    </details>
  );
}

/** The lead's turn: drafting, revising or settling. */
function LeadTurn({ turn, label, busy }: { turn: StudioDebateTurn; label: string; busy: string }) {
  return (
    <div className="max-w-4xl min-w-0 space-y-1 text-xs">
      <span className="text-xs font-medium">{label}</span>
      {turn.status === "running" ? (
        <p className="flex items-center gap-1 text-muted-foreground">
          <Loader2 className="size-3 animate-spin" /> {turn.line || busy} ·{" "}
          <Elapsed since={turn.at} />
        </p>
      ) : turn.status === "failed" ? (
        <Failed turn={turn} />
      ) : (
        <>
          <p>{turn.line}</p>
          {turn.points.map((p) => (
            <p key={p} className="text-2xs text-status-waiting">
              {p}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

function RoundLabel({ children }: { children: ReactNode }) {
  return <p className="pb-2 text-xs font-medium">{children}</p>;
}

function usageOf(turns: StudioDebateTurn[]) {
  return turns.reduce(
    (a, t) => ({
      calls: a.calls + (t.usage?.calls ?? 0),
      inputTokens: a.inputTokens + (t.usage?.inputTokens ?? 0),
      outputTokens: a.outputTokens + (t.usage?.outputTokens ?? 0),
      costUsd:
        t.usage?.costUsd === null || t.usage?.costUsd === undefined
          ? a.costUsd
          : (a.costUsd ?? 0) + t.usage.costUsd,
    }),
    { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null as number | null },
  );
}

/** How the specialists stand after the last round: "3 concerns, 1 no answer". */
function tally(turns: StudioDebateTurn[]): string {
  const last = new Map<string, StudioDebateTurn>();
  for (const t of turns) if (t.step === "critique" || t.step === "respond") last.set(t.who, t);
  const all = [...last.values()];
  const n = (f: (t: StudioDebateTurn) => boolean) => all.filter(f).length;
  const objects = n((t) => t.verdict === "object");
  const concerns = n((t) => t.verdict === "concern");
  const agrees = n((t) => t.verdict === "agree");
  const silent = n((t) => t.status === "failed");
  return [
    objects && `${objects} ${objects === 1 ? "objection" : "objections"}`,
    concerns && `${concerns} ${concerns === 1 ? "concern" : "concerns"}`,
    agrees && `${agrees} ${agrees === 1 ? "agrees" : "agree"}`,
    silent && `${silent} no answer`,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The outcome in one plain sentence: without "The panel agreed to", which the heading says, and
 * never the lead's own working notes (older runs wrote them in the first person).
 */
export function gistOf(line: string): string {
  const rest = line.replace(/^The panel agreed (that |to )?/, "").trim();
  if (/^(I|I'm|I've|We)\b/.test(rest)) return "Revised after the specialists' review.";
  const first = rest.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? rest;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** A topic the debate actually worked on: a critique round, and an outcome or work under way. */
const debated = (turns: StudioDebateTurn[]) =>
  turns.some((t) => t.step === "critique") &&
  (turns.some((t) => t.status === "running") ||
    turns.some(
      (t) => t.step === "agree" && t.status === "done" && t.line && !NOTHING_CHANGED.has(t.line),
    ));

/** What an agreement says when the debate changed nothing worth listing. */
const NOTHING_CHANGED = new Set([
  "The panel agreed the revised draft.",
  "The panel agreed most of it.",
]);

/** One thing the panel debated: a row with what they agreed, which opens to how they got there. */
function Topic({
  doc,
  about,
  turns,
  highlight,
}: {
  doc: StudioDoc;
  about: string;
  turns: StudioDebateTurn[];
  highlight: Set<string>;
}) {
  const draft = turns.find((t) => t.step === "draft");
  const round1 = turns.filter((t) => t.step === "critique");
  const revise = turns.find((t) => t.step === "revise");
  const round2 = turns.filter((t) => t.step === "respond");
  const agree = turns.find((t) => t.step === "agree");
  const lit = turns.some((t) => highlight.has(t.id));
  const running = turns.some((t) => t.status === "running");
  const [open, setOpen] = useState(lit);
  const ref = useRef<HTMLElement | null>(null);
  // Opened from a change on the Review page: bring its debate into view.
  useEffect(() => {
    if (lit) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [lit]);
  const gist =
    agree?.status === "done"
      ? gistOf(agree.line)
      : running
        ? "Debating now"
        : draft?.line && `First draft: ${draft.line}`;
  return (
    <section
      ref={ref}
      className="border-b border-border"
      id={`debate-${turns[0]?.id ?? about}`}
      data-testid="studio-debate-topic"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-3 px-5 py-2.5 text-left text-xs hover:bg-accent/40"
      >
        <ChevronRight
          className={cn(
            "mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block font-medium">
            {about === "The map" ? "The map as a whole" : about}
          </span>
          {!open && gist && <span className="block text-muted-foreground">{gist}</span>}
        </span>
        {running && <Loader2 className="size-3 shrink-0 animate-spin text-status-running" />}
        <span className="shrink-0 text-right text-2xs text-muted-foreground">{tally(turns)}</span>
      </button>
      {open && (
        <div className="space-y-4 pt-1 pr-5 pb-5 pl-11">
          {agree && (
            <div data-testid="studio-agreed">
              <LeadTurn turn={agree} label="The panel agreed" busy="Weighing the critiques" />
            </div>
          )}
          {draft && (
            <LeadTurn
              turn={draft}
              label={draft.status === "running" ? "First draft, being written" : "First draft"}
              busy="Drafting from the findings"
            />
          )}
          {round1.length > 0 && (
            <div>
              <RoundLabel>What each specialist said about the draft</RoundLabel>
              {round1.map((t) => (
                <Critique key={t.id} doc={doc} turn={t} />
              ))}
            </div>
          )}
          {revise && (
            <LeadTurn turn={revise} label="Revised draft" busy="Taking the panel's points" />
          )}
          {round2.length > 0 && (
            <div>
              <RoundLabel>What those with open concerns said about the revision</RoundLabel>
              {round2.map((t) => (
                <Critique key={t.id} doc={doc} turn={t} />
              ))}
            </div>
          )}
          <p className="text-2xs text-muted-foreground">{usageText(usageOf(turns))}</p>
        </div>
      )}
    </section>
  );
}

export function DebateView({
  doc,
  run,
  highlight = [],
}: {
  doc: StudioDoc;
  run: StudioScan | undefined;
  /** Turns to mark, such as those behind a change the person opened. */
  highlight?: string[];
}) {
  if (!run || run.debate.length === 0) {
    return (
      <p className="px-5 pb-4 text-xs text-muted-foreground">
        {run?.status === "running"
          ? "The debate starts once the sources are read."
          : run
            ? "This run has no debate to show."
            : "After a run, each thing the specialists debated is listed here, with what they agreed and why."}
      </p>
    );
  }
  const lit = new Set(highlight);
  return (
    <div className="border-t border-border" data-testid="studio-debate">
      {topics(run.debate)
        .filter((t) => debated(t.turns))
        .map((t) => (
          <Topic
            key={t.turns[0]?.id ?? t.about}
            doc={doc}
            about={t.about}
            turns={t.turns}
            highlight={lit}
          />
        ))}
    </div>
  );
}
