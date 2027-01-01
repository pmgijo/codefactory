import { compareEvalRuns, type EvalsView } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, SearchCheck } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { evalsKey, useEvals } from "@/lib/evals";
import { AuditPanel } from "./evals-audit";
import { GapsPanel, UnsurePanel } from "./evals-gaps";
import { GoldPanel } from "./evals-gold";
import { HistoryPanel } from "./evals-history";
import { MappingPanel } from "./evals-mapping";
import { Panel, version, when } from "./evals-parts";
import { StepsTable } from "./evals-steps";
import { EVALS_TABS, type EvalsTab, EvalsTabs, TRUTH_KINDS, type TruthKind } from "./evals-tabs";

/**
 * A project's evals, the width of the page, in two tabs. Ground truth scores the compare (gap
 * analysis) and matching (feature to capability) against the person's own calls. The audit shows
 * the steps' share right with their trend and the gaps on the left, what to fix and the run
 * history on the right; a run from the history opens its own results, against the run before it.
 */
export function EvalsBody({ projectId }: { projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const query = useEvals(projectId);
  const [picked, setPicked] = useState<string | null>(null);
  const [tab, setTab] = useState<EvalsTab | null>(null);
  const [truth, setTruth] = useState<TruthKind>("gaps");
  const keep = (view: EvalsView) => queryClient.setQueryData(evalsKey(projectId), view);
  const fail = (error: unknown) =>
    toast.error(error instanceof Error ? error.message : String(error));
  const run = useMutation({
    mutationFn: (check: string | null) => client.studio.runEvals(projectId, check),
    onSuccess: (view) => {
      keep(view);
      setPicked(null);
    },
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
  const latest = view.runs[0];
  // A run that only scored the ground truth has no audit to show.
  const done = view.runs.filter((r) => r.status === "done" && r.checks.length > 0);
  const scored = view.runs.find((r) => r.status === "done" && r.gold);
  const now = done.find((r) => r.id === picked) ?? done[0];
  const before = now ? (done[done.indexOf(now) + 1] ?? null) : null;
  const history = now ? done.slice(done.indexOf(now)).reverse() : [];
  const gaps = now ? compareEvalRuns(now, before) : [];
  const busy = view.running || run.isPending;
  const onMark = (s: { id: string }, m: "right" | "wrong" | null) =>
    now && mark.mutate({ runId: now.id, sampleId: s.id, mark: m });
  // Opens on the audit once one ran, else on the ground truth.
  const shown: EvalsTab = tab ?? (now ? "audit" : "truth");
  return (
    <div className="space-y-4 px-6 py-5" data-testid="evals-body">
      <EvalsTabs tabs={EVALS_TABS} value={shown} onChange={setTab} testId="evals-tabs" />
      {latest?.status === "running" && (
        <p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
          <Loader2 className="mr-1.5 inline size-3.5 animate-spin text-primary" />
          {latest.step || "Starting"}. You can leave this page.
        </p>
      )}
      {latest?.status === "failed" && (
        <p className="text-xs text-status-failed">The last run stopped: {latest.error}</p>
      )}
      {shown === "truth" ? (
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Your own calls on a small set, kept apart: verdicts on rules score the gap analysis,
            places of old features score matching. Nothing in the project changes.
          </p>
          <EvalsTabs tabs={TRUTH_KINDS} value={truth} onChange={setTruth} testId="evals-truth" />
          {truth === "mapping" ? (
            <MappingPanel projectId={projectId} view={view} />
          ) : view.goldCandidates.length > 0 || view.gold ? (
            <GoldPanel
              projectId={projectId}
              view={view}
              latest={scored}
              scoring={busy}
              onScore={() => run.mutate("gold")}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              No capability has old features to compare yet, so there is nothing to draft from.
            </p>
          )}
        </div>
      ) : (
        <AuditTab
          view={view}
          busy={busy}
          onRun={(check) => run.mutate(check)}
          content={
            !now ? (
              <p className="text-sm text-muted-foreground">
                No audit runs yet. It checks: {view.checks.map((c) => c.label).join(", ")}.
              </p>
            ) : (
              <>
                <p className="text-2xs text-muted-foreground">
                  Showing the run of {when(now.finishedAt ?? now.startedAt)}, Code Factory{" "}
                  {version(now)}
                  {before
                    ? `, against ${when(before.finishedAt ?? before.startedAt)}`
                    : ", the first run"}
                  {now !== done[0] && (
                    <button
                      type="button"
                      onClick={() => setPicked(null)}
                      className="ml-2 text-primary hover:underline"
                    >
                      Show the latest
                    </button>
                  )}
                </p>
                <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
                  <div className="min-w-0 space-y-4">
                    <StepsTable projectId={projectId} run={now} before={before} history={history} />
                    <AuditPanel run={now} />
                    <GapsPanel run={now} gaps={gaps} busy={mark.isPending} onMark={onMark} />
                    <UnsurePanel run={now} busy={mark.isPending} onMark={onMark} />
                  </div>
                  <div className="min-w-0 space-y-4">
                    {now.fixes.length > 0 && (
                      <Panel title="What to fix" testId="evals-fixes">
                        <ol className="list-decimal space-y-1.5 py-3 pr-4 pl-8 text-xs leading-snug">
                          {now.fixes.map((f) => (
                            <li key={f}>{f}</li>
                          ))}
                        </ol>
                      </Panel>
                    )}
                    <HistoryPanel runs={view.runs} shown={now.id} onPick={setPicked} />
                  </div>
                </div>
              </>
            )
          }
        />
      )}
    </div>
  );
}

/** The audit tab: what it does, its run buttons, then the run shown. */
function AuditTab({
  view,
  busy,
  onRun,
  content,
}: {
  view: EvalsView;
  busy: boolean;
  onRun: (check: string | null) => void;
  content: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          A second agent re-checks a sample of every step's results against the code, with no
          verdicts of yours behind it. Nothing in the project changes.
        </p>
        {view.checks.some((c) => c.id === "audit") && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            title="Audits the compare alone: about ten points of each of six capabilities (heavy on screens, rules and calls), checked against both apps' code with searches of every app"
            onClick={() => onRun("audit")}
            data-testid="evals-run-audit"
          >
            <SearchCheck /> Audit the compare
          </Button>
        )}
        <Button size="sm" disabled={busy} onClick={() => onRun(null)}>
          {busy ? <Loader2 className="animate-spin" /> : <Play />}
          {busy ? "Running…" : view.runs.length ? "Run the audit again" : "Run the audit"}
        </Button>
      </div>
      {content}
    </div>
  );
}
