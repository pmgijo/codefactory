import {
  accuracyOf,
  compareEvalRuns,
  type EvalGapState,
  type EvalRun,
  type EvalSample,
  type EvalsView,
  gapCode,
} from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Play, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { cn } from "@/lib/utils";

const key = (projectId: string) => ["evals", projectId] as const;

const STATE: Record<EvalGapState, { label: string; className: string }> = {
  new: { label: "New", className: "bg-status-failed/15 text-status-failed" },
  still: { label: "Still there", className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  fixed: { label: "Fixed", className: "bg-status-done/15 text-status-done" },
};

/** A project's evals: run them, see accuracy per step against the last run, and the gaps. */
export function EvalsBody({ projectId }: { projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: key(projectId),
    queryFn: () => client.studio.evals(projectId),
    refetchInterval: (q) => (q.state.data?.running ? 2_500 : false),
    retry: 1,
  });
  const keep = (view: EvalsView) => queryClient.setQueryData(key(projectId), view);
  const fail = (error: unknown) =>
    toast.error(error instanceof Error ? error.message : String(error));
  const run = useMutation({
    mutationFn: () => client.studio.runEvals(projectId),
    onSuccess: keep,
    onError: fail,
  });
  const mark = useMutation({
    mutationFn: (req: { runId: string; sampleId: string; mark: "right" | "wrong" | null }) =>
      client.studio.markEval(projectId, req),
    onSuccess: keep,
    onError: fail,
  });
  const view = query.data;
  if (!view && query.isError) {
    const why = query.error instanceof Error ? query.error.message : String(query.error);
    // An older server has no evals yet: it answers "not found" until it is restarted.
    const old = /not found|404/i.test(why);
    return (
      <div className="space-y-3 px-6 py-6 text-sm" data-testid="evals-error">
        <p className="text-status-failed">Evals couldn't be read: {why}</p>
        {old && (
          <p className="text-muted-foreground">
            The server may still be running an older Code Factory. Stop pnpm dev with Ctrl+C, start
            it again, then retry.
          </p>
        )}
        <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
          Retry
        </Button>
      </div>
    );
  }
  if (!view) return <p className="px-6 py-6 text-sm text-muted-foreground">Loading…</p>;
  const [latest, ...older] = view.runs;
  const now = latest?.status === "running" ? older.find((r) => r.status === "done") : latest;
  const before = view.runs.filter((r) => r.status === "done" && r !== now)[0] ?? null;
  const gaps = now?.status === "done" ? compareEvalRuns(now, before) : [];
  const busy = view.running || run.isPending;
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-6">
      <section className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          Each run picks saved results of the agent steps, checks them again against the real code
          (a search first, then an agent reads only what it found) and lists the wrong ones. Last
          run's wrong ones are checked again, so each shows as fixed or still there. Nothing in the
          project changes.
        </p>
        <Button disabled={busy} onClick={() => run.mutate()}>
          {busy ? <Loader2 className="animate-spin" /> : <Play />}
          {busy ? "Running…" : view.runs.length ? "Run evals again" : "Run evals"}
        </Button>
      </section>
      {latest?.status === "running" && (
        <p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <Loader2 className="mr-1.5 inline size-3.5 animate-spin text-primary" />
          {latest.step || "Starting"}. You can leave this page.
        </p>
      )}
      {latest?.status === "failed" && (
        <p className="text-sm text-status-failed">The last run stopped: {latest.error}</p>
      )}
      {!now ? (
        view.runs.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No runs yet. Checks: {view.checks.map((c) => c.label).join(", ")}.
          </p>
        )
      ) : (
        <>
          <RunLine run={now} before={before} />
          <Accuracy now={now} before={before} />
          <Gaps
            run={now}
            gaps={gaps}
            busy={mark.isPending}
            onMark={(s, m) => mark.mutate({ runId: now.id, sampleId: s.id, mark: m })}
          />
          {now.fixes.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">What to fix</h2>
              <ol className="list-decimal space-y-1.5 pl-5 text-[15px] leading-snug">
                {now.fixes.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function when(at: string | null): string {
  return at
    ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "";
}

function version(run: EvalRun): string {
  return `Code Factory ${run.version}${run.commit ? ` (${run.commit})` : ""}`;
}

function RunLine({ run, before }: { run: EvalRun; before: EvalRun | null }) {
  return (
    <p className="text-xs text-muted-foreground">
      This run: {when(run.finishedAt ?? run.startedAt)} on {version(run)}
      {before
        ? ` · compared with ${when(before.finishedAt ?? before.startedAt)} on ${version(before)}`
        : " · the first run"}
    </p>
  );
}

const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

function Accuracy({ now, before }: { now: EvalRun; before: EvalRun | null }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">Right per step</h2>
      <table className="w-full text-[15px]">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 font-normal">Step</th>
            <th className="py-1 font-normal">Before</th>
            <th className="py-1 font-normal">Now</th>
            <th className="py-1 font-normal">Checked</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {now.checks.map((c) => {
            const was = before?.checks.find((b) => b.check === c.check);
            const a = accuracyOf(c);
            const b = was && !was.skipped ? accuracyOf(was) : null;
            const up = a !== null && b !== null ? a - b : null;
            return (
              <tr key={c.check}>
                <td className="py-1.5 font-medium">{c.label}</td>
                <td className="py-1.5 tabular-nums text-muted-foreground">{pct(b)}</td>
                <td className="py-1.5 tabular-nums">
                  {c.skipped ? (
                    <span className="text-sm text-muted-foreground">{c.skipped}</span>
                  ) : (
                    <>
                      <span className="font-semibold">{pct(a)}</span>
                      {up !== null && Math.abs(up) >= 0.005 && (
                        <span
                          className={cn(
                            "ml-2 text-xs",
                            up > 0 ? "text-status-done" : "text-status-failed",
                          )}
                        >
                          {up > 0 ? "▲" : "▼"} {Math.round(Math.abs(up) * 100)}
                        </span>
                      )}
                    </>
                  )}
                </td>
                <td className="py-1.5 text-xs text-muted-foreground tabular-nums">
                  {c.skipped
                    ? ""
                    : `${c.right} right, ${c.wrong} wrong${c.unsure ? `, ${c.unsure} unsure` : ""}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Gaps({
  run,
  gaps,
  busy,
  onMark,
}: {
  run: EvalRun;
  gaps: { sample: EvalSample; state: EvalGapState }[];
  busy: boolean;
  onMark: (s: EvalSample, mark: "right" | "wrong" | null) => void;
}) {
  const label = (check: string) => run.checks.find((c) => c.check === check)?.label ?? check;
  const open = gaps.filter((g) => g.state !== "fixed").length;
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">
        Gaps: {open} open{gaps.length > open ? `, ${gaps.length - open} fixed` : ""}
      </h2>
      {gaps.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every result checked was right or unsure.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {gaps.map(({ sample: s, state }) => (
            <li key={s.id} className="flex items-start gap-3 px-3 py-2">
              <span
                className={cn(
                  "mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold",
                  STATE[state].className,
                )}
              >
                {STATE[state].label}
              </span>
              <div className="min-w-0 flex-1 text-[15px] leading-snug">
                <span className="mr-2 font-mono text-xs text-muted-foreground">{gapCode(s)}</span>
                <span className="font-medium">{label(s.check)}</span> · {s.subject}.{" "}
                <span className="text-muted-foreground">
                  It said: {s.claim}. {s.why}
                </span>
                {s.mark && (
                  <span className="ml-1 text-xs text-muted-foreground">
                    (you marked it {s.mark})
                  </span>
                )}
              </div>
              {state !== "fixed" && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="xs"
                    variant={s.mark === "wrong" ? "secondary" : "ghost"}
                    disabled={busy}
                    title="The step got it wrong: keep it in the golden set"
                    onClick={() => onMark(s, s.mark === "wrong" ? null : "wrong")}
                  >
                    <X /> Wrong
                  </Button>
                  <Button
                    size="xs"
                    variant={s.mark === "right" ? "secondary" : "ghost"}
                    disabled={busy}
                    title="The step was right after all; the check was wrong"
                    onClick={() => onMark(s, s.mark === "right" ? null : "right")}
                  >
                    <Check /> Right
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
