import type { StudioDebateTurn, StudioDoc, StudioScan } from "@codefactory/contracts";
import { CircleAlert, CircleCheck, CircleX, Gavel, Loader2, PenLine } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEBATER_LABEL, EvidenceChips, usageText } from "./synth-bits";

/**
 * How the panel reached its outcome, topic by topic (the map, then each capability): the lead
 * analyst's draft, each specialist's critique side by side, and what they agreed, with where a
 * specialist still disagrees. Live while a synthesis runs; kept afterwards as that run's history.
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
          <span className="flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> Reading the draft…
          </span>
        ) : v ? (
          <span className={cn("ml-auto flex items-center gap-1", v.tone)}>
            <v.icon className="size-3" /> {v.label}
          </span>
        ) : turn.status === "failed" ? (
          <span className="ml-auto text-status-failed">Didn't answer</span>
        ) : null}
      </div>
      {turn.line && <p className="text-xs">{turn.line}</p>}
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
  const critiques = turns.filter((t) => t.step === "critique");
  const agree = turns.find((t) => t.step === "agree");
  const lit = turns.some((t) => highlight.has(t.id));
  return (
    <section
      className={cn(
        "space-y-2 rounded-lg border border-border px-4 py-3",
        lit && "border-primary/60",
      )}
      id={`debate-${turns[0]?.id ?? about}`}
      data-testid="studio-debate-topic"
    >
      <h3 className="text-[13px] font-medium">{about}</h3>
      {draft && (
        <div className="flex items-start gap-2 text-xs">
          <PenLine className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <span className="text-2xs font-medium text-muted-foreground">
              {DEBATER_LABEL.lead} drafted
            </span>
            {draft.status === "running" ? (
              <p className="flex items-center gap-1 text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> Drafting from the evidence…
              </p>
            ) : (
              <p className={cn(draft.status === "failed" && "text-status-failed")}>{draft.line}</p>
            )}
          </div>
        </div>
      )}
      {critiques.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {critiques.map((t) => (
            <Critique key={t.id} doc={doc} turn={t} />
          ))}
        </div>
      )}
      {agree && (
        <div
          className="flex items-start gap-2 rounded-md bg-accent/50 px-3 py-2 text-xs"
          data-testid="studio-agreed"
        >
          <Gavel className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <div className="min-w-0 space-y-0.5">
            <span className="text-2xs font-medium text-muted-foreground">The panel agreed</span>
            {agree.status === "running" ? (
              <p className="flex items-center gap-1 text-muted-foreground">
                <Loader2 className="size-3 animate-spin" /> Weighing the critiques…
              </p>
            ) : (
              <>
                <p>{agree.line}</p>
                {agree.points.map((p) => (
                  <p key={p} className="text-2xs text-status-waiting">
                    {p}
                  </p>
                ))}
              </>
            )}
          </div>
        </div>
      )}
      <p className="text-3xs text-muted-foreground">
        {usageText(
          turns.reduce(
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
          ),
        )}
      </p>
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
    <div className="space-y-3 px-5 py-4" data-testid="studio-debate">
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
