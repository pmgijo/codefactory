import type { EvalRun, EvalsView, GoldScore } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Target } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { evalsKey } from "@/lib/evals";
import { GoldPicker } from "./evals-gold-pick";
import { GoldReview } from "./evals-gold-review";
import { said, VERDICT } from "./evals-gold-words";
import { Panel, when } from "./evals-parts";

/**
 * Ground truth: the person's own verdicts on a small set of rules, which the compare is scored
 * against on every run, with no agent asked. Pick capabilities, let an agent draft, review each
 * draft; until then the panel says which step is next.
 */
export function GoldPanel({
  projectId,
  view,
  latest,
  scoring,
  onScore,
}: {
  projectId: string;
  view: EvalsView;
  /** The newest finished run, for its score. */
  latest: EvalRun | undefined;
  scoring: boolean;
  onScore: () => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [picking, setPicking] = useState(false);
  const keep = (v: EvalsView) => queryClient.setQueryData(evalsKey(projectId), v);
  const fail = (error: unknown) =>
    toast.error(error instanceof Error ? error.message : String(error));
  const draft = useMutation({
    mutationFn: (capabilityIds: string[]) => client.studio.draftGold(projectId, { capabilityIds }),
    onSuccess: (v) => {
      keep(v);
      setPicking(false);
    },
    onError: fail,
  });
  const review = useMutation({
    mutationFn: (req: Parameters<typeof client.studio.reviewGold>[1]) =>
      client.studio.reviewGold(projectId, req),
    onSuccess: keep,
    onError: fail,
  });
  const gold = view.gold;
  const reviewed = gold?.items.filter((i) => i.review).length ?? 0;
  const total = gold?.items.length ?? 0;
  const drafting = gold?.status === "drafting";
  const aside = gold && !drafting && !picking && (
    <Button size="xs" variant="ghost" onClick={() => setPicking(true)}>
      Pick other capabilities
    </Button>
  );
  return (
    <Panel
      title={
        <span className="flex items-center gap-1.5">
          <Target className="size-3.5" /> Ground truth
          <span className="font-normal text-muted-foreground">
            {gold && total > 0
              ? `· your verdicts on ${total} rules, ${reviewed} reviewed`
              : "· your own verdicts, the compare scored against them"}
          </span>
        </span>
      }
      aside={aside}
      testId="evals-gold"
    >
      {!gold || picking ? (
        <GoldPicker
          candidates={view.goldCandidates}
          busy={draft.isPending}
          onDraft={(ids) => draft.mutate(ids)}
          onCancel={gold ? () => setPicking(false) : undefined}
        />
      ) : drafting ? (
        <p className="px-4 py-3 text-xs">
          <Loader2 className="mr-1.5 inline size-3.5 animate-spin text-primary" />
          {gold.step || "Starting"}. You can leave this page; your reviews of the same rules are
          kept.
        </p>
      ) : (
        <>
          {gold.status === "failed" && (
            <p className="px-4 pt-3 text-xs text-status-failed">
              The draft stopped: {gold.error}. Pick other capabilities to draft again.
            </p>
          )}
          <Score
            score={latest?.gold ?? null}
            at={latest?.finishedAt ?? null}
            reviewed={reviewed}
            scoring={scoring}
            onScore={onScore}
          />
          <p className="border-t border-border px-4 py-2 text-2xs text-muted-foreground">
            Drafted {when(gold.draftedAt)} with Code Factory {gold.version}
            {gold.commit ? ` · ${gold.commit}` : ""}. Mark each draft Right or Wrong; only reviewed
            rules are scored.
          </p>
          <GoldReview
            items={gold.items}
            busy={review.isPending}
            onReview={(itemId, r) => review.mutate({ itemId, ...r })}
          />
        </>
      )}
    </Panel>
  );
}

function Score({
  score,
  at,
  reviewed,
  scoring,
  onScore,
}: {
  score: GoldScore | null;
  at: string | null;
  reviewed: number;
  scoring: boolean;
  onScore: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2 px-4 py-3" data-testid="gold-score">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm">
          {score && score.total > 0 ? (
            <>
              The compare got{" "}
              <strong className="tabular-nums">
                {score.right} of {score.total}
              </strong>{" "}
              right ({Math.round((score.right / score.total) * 100)}%)
              <span className="ml-1.5 text-2xs text-muted-foreground">at {when(at)}</span>
            </>
          ) : reviewed === 0 ? (
            <span className="text-xs text-muted-foreground">
              Review a few drafts below, then score the compare against them.
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              Not scored yet. Score it now, or it's scored on the next eval run.
            </span>
          )}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={scoring || reviewed === 0}
          onClick={onScore}
          title="Lines the latest compare up against your reviewed verdicts. No agent is asked."
          data-testid="gold-score-run"
        >
          {scoring && <Loader2 className="animate-spin" />}
          Score the compare
        </Button>
      </div>
      {score && score.confusion.some((c) => c.truth !== c.got) && (
        <>
          <table className="w-full max-w-xl text-xs">
            <thead>
              <tr className="border-b border-border text-left text-2xs text-muted-foreground">
                <th className="py-1 font-normal">Your verdict</th>
                <th className="py-1 font-normal">The compare said</th>
                <th className="py-1 text-right font-normal">Rules</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {score.confusion
                .filter((c) => c.truth !== c.got)
                .map((c) => (
                  <tr key={`${c.truth}|${c.got}`}>
                    <td className="py-1">{VERDICT[c.truth]}</td>
                    <td className="py-1 text-status-failed">{said(c.got)}</td>
                    <td className="py-1 text-right">{c.n}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <button
            type="button"
            className="text-2xs text-primary hover:underline"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "Hide" : "Show"} the {score.misses.length} it got wrong
          </button>
          {open && (
            <ul className="space-y-1 text-xs">
              {score.misses.map((m) => (
                <li key={m.id} className="leading-snug">
                  <span className="text-muted-foreground">{m.capability}: </span>
                  {m.subject}{" "}
                  <span className="text-muted-foreground">
                    (you: {VERDICT[m.truth]}; compare: {said(m.got)})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
