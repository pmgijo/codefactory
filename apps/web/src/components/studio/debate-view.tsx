import type { StudioDebateTurn, StudioDoc, StudioScan } from "@codefactory/contracts";
import {
  CircleAlert,
  CircleCheck,
  CircleX,
  Gavel,
  Loader2,
  PenLine,
  RefreshCw,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { DEBATER_LABEL, EvidenceChips, usageText } from "./synth-bits";

/**
 * How the panel reached its outcome, topic by topic (the map, then each capability): the lead
 * analyst's draft, round 1 (each specialist's critique side by side), the revised draft, round 2
 * (concerns the lead didn't take go back to who raised them), and what they agreed, with anything
 * still disputed sent to you. Live while a synthesis runs; kept afterwards as that run's history.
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

function Critique({ doc, turn }: { doc: StudioDoc; turn: StudioDebateTurn }) {
  const v = turn.verdict ? VERDICT[turn.verdict] : null;
  return (
    <div
      className="min-w-0 space-y-1 rounded-md border border-border bg-card px-3 py-2"
      data-testid="studio-critique"
    >
      <div className="flex items-center gap-1.5 text-2xs">
        <span className="font-medium text-foreground">{DEBATER_LABEL[turn.who]}</span>
        {turn.status === "running" ? (
          <span className="ml-auto flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-3 animate-spin" />
            {turn.line || "Reading the draft"} · <Elapsed since={turn.at} />
          </span>
        ) : v ? (
          <span className={cn("ml-auto flex items-center gap-1", v.tone)}>
            <v.icon className="size-3" /> {v.label}
          </span>
        ) : turn.status === "failed" ? (
          <span className="ml-auto text-status-failed">Didn't answer; the debate went on</span>
        ) : null}
      </div>
      {turn.status === "failed" ? (
        <Failed turn={turn} />
      ) : (
        turn.status === "done" && turn.line && <p className="text-xs">{turn.line}</p>
      )}
      {turn.points.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-2xs text-muted-foreground">
          {turn.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <EvidenceChips doc={doc} ids={turn.evidence} max={4} />
    </div>
  );
}

/** The lead's turn: drafting, revising or settling. */
function LeadTurn({
  turn,
  label,
  busy,
  icon,
}: {
  turn: StudioDebateTurn;
  label: string;
  busy: string;
  icon: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 text-xs">
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
      <div className="min-w-0 space-y-0.5">
        <span className="text-2xs font-medium text-muted-foreground">{label}</span>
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
    </div>
  );
}

function RoundLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-3xs font-semibold tracking-wider text-muted-foreground uppercase">
      {children}
    </p>
  );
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
  return (
    <section
      className={cn(
        "space-y-2.5 border-b border-border py-4 first:pt-0 last:border-b-0",
        lit && "border-l-2 border-l-primary pl-3",
      )}
      id={`debate-${turns[0]?.id ?? about}`}
      data-testid="studio-debate-topic"
    >
      <h3 className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
        {about}
      </h3>
      {draft && (
        <LeadTurn
          turn={draft}
          label={
            draft.status === "running"
              ? `${DEBATER_LABEL.lead} is drafting`
              : `${DEBATER_LABEL.lead} drafted`
          }
          busy="Drafting from the evidence"
          icon={<PenLine className="size-3.5" />}
        />
      )}
      {round1.length > 0 && (
        <div className="space-y-1.5">
          <RoundLabel>
            Round 1 · each specialist critiques the draft · {usageText(usageOf(round1))}
          </RoundLabel>
          <div className="grid gap-2 sm:grid-cols-2">
            {round1.map((t) => (
              <Critique key={t.id} doc={doc} turn={t} />
            ))}
          </div>
        </div>
      )}
      {revise && (
        <LeadTurn
          turn={revise}
          label="Revised draft"
          busy="Taking the panel's points"
          icon={<RefreshCw className="size-3.5" />}
        />
      )}
      {round2.length > 0 && (
        <div className="space-y-1.5">
          <RoundLabel>
            Round 2 · concerns go back to who raised them · {usageText(usageOf(round2))}
          </RoundLabel>
          <div className="grid gap-2 sm:grid-cols-2">
            {round2.map((t) => (
              <Critique key={t.id} doc={doc} turn={t} />
            ))}
          </div>
        </div>
      )}
      {agree && (
        <div className="rounded-md bg-accent/50 px-3 py-2" data-testid="studio-agreed">
          <LeadTurn
            turn={agree}
            label="The panel agreed"
            busy="Weighing the critiques"
            icon={<Gavel className="size-3.5 text-primary" />}
          />
        </div>
      )}
      <p className="text-2xs text-muted-foreground">{usageText(usageOf(turns))}</p>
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
      <p className="px-5 py-6 text-xs text-muted-foreground">
        {run?.status === "running"
          ? "The panel starts once the sources are read into evidence."
          : "No debate yet. Press Synthesize: the lead analyst drafts the map from all the evidence, four specialists critique it side by side, and the lead settles what they agree on. Then each gap gets the same debate for its epics and stories."}
      </p>
    );
  }
  const lit = new Set(highlight);
  return (
    <div className="px-5 py-4" data-testid="studio-debate">
      {topics(run.debate).map((t) => (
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
