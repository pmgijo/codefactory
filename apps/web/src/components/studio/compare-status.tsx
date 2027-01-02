import type { StudioParity, StudioView } from "@codefactory/contracts";
import { Loader2, RotateCcw, RotateCw, Square } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { JobDial } from "./job-dial";
import { time } from "./source-rows";

/**
 * Where the compare stands, honestly: a capability counts as compared only when every check on it
 * finished. The first one that fails stops the run, and it shows here with why; its finished
 * checks are kept. Retry asks only the failed checks, then carries on with the rest.
 */

/** Every check finished. */
const compared = (p: StudioParity) => p.status === "done";
/** A check failed, and why is known. */
const failing = (p: StudioParity) => p.failed.length > 0 && p.status !== "checking";

/** How far the compare running now is: its batch's capabilities by how each ended. */
export function compareProgress(view: StudioView): {
  done: number;
  total: number;
  compared: number;
  failed: number;
  /** Compared in earlier runs: kept, and not part of this run's count. */
  before: number;
  started: string | null;
  last: string | null;
  now: {
    id: string;
    name: string;
    steps: { done: number; total: number };
    provider: string | null;
  }[];
  /** Sorting the old rules before the first capability: batches done of all. */
  prep: { done: number; total: number } | null;
} | null {
  const checking = view.doc.parity.filter((p) => p.status === "checking");
  if (checking.length === 0) return null;
  const at = checking[0]?.startedAt;
  const batch = view.doc.parity.filter((p) => p.startedAt === at);
  const ended = batch.filter((p) => p.status !== "checking");
  // Earlier results stay on show: those of other runs, and those of this run's capabilities
  // still waiting for their turn.
  const before = view.doc.parity.filter(
    (p) =>
      (p.startedAt !== at && compared(p)) ||
      (p.startedAt === at && p.status === "checking" && p.before === "done"),
  ).length;
  const finished = ended
    .map((p) => p.finishedAt)
    .filter((t): t is string => Boolean(t))
    .sort();
  const names = new Map(
    view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name] as const)),
  );
  // The capabilities the agents are on right now, with how far each has got.
  const now = checking.flatMap((c) =>
    c.steps
      ? [
          {
            id: c.capabilityId,
            name: names.get(c.capabilityId) ?? c.capabilityId,
            steps: c.steps,
            provider: c.provider ?? null,
          },
        ]
      : [],
  );
  const prep = view.doc.parityPrep;
  return {
    now,
    prep: prep ? { done: prep.done, total: prep.total } : null,
    done: ended.length,
    total: batch.length,
    compared: ended.filter(compared).length,
    failed: ended.filter(failing).length,
    before,
    started: at ?? null,
    last: finished.at(-1) ?? null,
  };
}

const n = (k: number) => k.toLocaleString();

/** The provider a capability's calls stay on, as its row's tag says it. */
const PROVIDER_TAG: Record<string, string> = { claude: "Claude", copilot: "Copilot" };

/** The line while the compare sorts the old rules, before its first capability. */
export const prepLine = (prep: { done: number; total: number }) =>
  `Preparing: sorting rules by what they are about, ${n(prep.done)} of ${n(prep.total)}`;

/** The running compare: how far, what each finished one came to, and a way to stop it. */
export function CompareProgress({ projectId, view }: { projectId: string; view: StudioView }) {
  const stop = useStudioCommand(projectId, (c, id) => c.studio.stopParity(id), {
    success: "Stopped. What finished is kept; the rest is as it was before.",
  });
  const p = compareProgress(view);
  if (!p) return null;
  const share = p.total ? p.done / p.total : 0;
  return (
    <div
      className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs"
      data-testid="studio-parity-comparing"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        <span className="font-medium">Comparing the old app with the new one</span>
        <span className="min-w-0 flex-1 text-muted-foreground tabular-nums">
          {`${n(p.compared)} of ${n(p.total)} compared in this run (${Math.round(share * 100)}%)${p.before > 0 ? `, plus ${n(p.before)} compared before and kept` : ""}${p.failed > 0 ? `, ${n(p.failed)} couldn't finish and wait for Retry` : ""}. You can leave this page.`}
        </span>
        <Button
          size="xs"
          variant="outline"
          disabled={stop.isPending}
          title="Ends this run. Every finished check is kept; capabilities still being checked go back to how they were."
          onClick={stop.mutate}
          data-testid="studio-parity-stop"
        >
          <Square /> Stop
        </Button>
      </div>
      <JobDial projectId={projectId} view={view} job="compare" compact />
      {p.started && (
        <p className="text-2xs text-muted-foreground">
          Started {time(p.started)}
          {p.last
            ? ` · last one finished ${time(p.last)}`
            : p.prep
              ? " · preparing the rules first"
              : " · waiting for the first to finish"}
          {view.doc.homeCheck?.status === "checking"
            ? " · the agents are also placing old features, so this goes slower until that's done"
            : ""}
        </p>
      )}
      {p.prep && (
        <div className="space-y-1" data-testid="studio-parity-prep">
          <p className="text-2xs text-muted-foreground tabular-nums">{prepLine(p.prep)}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${p.prep.total ? (p.prep.done / p.prep.total) * 100 : 0}%` }}
            />
          </div>
        </div>
      )}
      {p.now.length > 0 && (
        <ul
          className="grid gap-x-4 gap-y-0.5 text-2xs text-muted-foreground sm:grid-cols-2 xl:grid-cols-3"
          data-testid="studio-parity-now"
        >
          {p.now.map((c) => (
            <li key={c.id} className="flex min-w-0 items-center gap-1.5 tabular-nums">
              <span className="min-w-0 truncate text-foreground" title={c.name}>
                {c.name}
              </span>
              {c.provider && (
                <span
                  className="shrink-0 rounded border border-border px-1 text-[10px] leading-4"
                  data-testid="studio-parity-provider"
                >
                  {PROVIDER_TAG[c.provider] ?? c.provider}
                </span>
              )}
              <span className="ml-auto shrink-0">
                {c.steps.done === 0
                  ? "starting its checks"
                  : c.steps.total > 1
                    ? `${c.steps.done} of ${c.steps.total} checks`
                    : "finishing"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Why the compare stopped: each capability with a failed check, the checks and why, plainly.
 * One button asks only those checks again; the rest wait for the next compare.
 */
export function CompareProblems({ projectId, view }: { projectId: string; view: StudioView }) {
  const [more, setMore] = useState(false);
  const retry = useStudioCommand(projectId, (c, id) => c.studio.retryParity(id), {
    success: "Asking the failed checks again. The rest wait for the next compare.",
  });
  const busy = view.doc.parity.some((p) => p.status === "checking");
  const list = view.doc.parity
    .filter(failing)
    .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
  if (list.length === 0) return null;
  const names = new Map(
    view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c.name] as const)),
  );
  const shown = more ? list : list.slice(0, 3);
  return (
    <section
      className="rounded-md border border-status-failed/40 bg-status-failed/5 px-3 py-2 text-xs"
      aria-label="Why the compare stopped"
      data-testid="studio-parity-problems"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 font-medium">
          {busy
            ? "A compare couldn't finish"
            : `The compare stopped: ${n(list.length)} ${list.length === 1 ? "capability" : "capabilities"} couldn't finish`}
        </span>
        <Button
          size="xs"
          variant="outline"
          disabled={busy || retry.isPending}
          title="Asks only the checks that failed, then compares the rest not compared yet. Checks that finished aren't asked again."
          onClick={retry.mutate}
          data-testid="studio-parity-retry"
        >
          <RotateCw /> Retry the failed ones
        </Button>
      </div>
      <ul className="mt-1 space-y-1">
        {shown.map((p) => (
          <li key={p.capabilityId}>
            <span className="text-foreground">
              {names.get(p.capabilityId) ?? "A capability no longer on the map"}
            </span>
            <span className="text-2xs text-muted-foreground">
              {p.finishedAt ? ` · ${time(p.finishedAt)}` : ""}
            </span>
            {p.failed.map((f) => (
              <p key={f.check} className="text-2xs text-muted-foreground">
                {f.name}: {f.error}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {list.length > shown.length && (
        <button
          type="button"
          onClick={() => setMore(true)}
          className="mt-1 text-2xs text-muted-foreground hover:text-foreground"
        >
          Show {n(list.length - shown.length)} more
        </button>
      )}
      <p className="mt-1 text-2xs text-muted-foreground">
        Their finished checks are kept, and nothing is asked again until you retry.
      </p>
    </section>
  );
}

/**
 * The person's Recompare: every check asked again, saved answers or not, for one capability or
 * for all. All asks first, since it uses tokens for each capability; it stops at the first one
 * that fails, like any compare.
 */
export function RecompareButton({
  projectId,
  view,
  capabilityId = null,
}: {
  projectId: string;
  view: StudioView;
  capabilityId?: string | null;
}) {
  const [asking, setAsking] = useState(false);
  const run = useStudioCommand(projectId, (c, id) => c.studio.recompareParity(id, capabilityId), {
    success: "Comparing again from scratch.",
  });
  const busy = view.doc.parity.some((p) => p.status === "checking");
  const all = view.doc.parity.filter((p) => p.status !== "checking").length;
  if (!capabilityId && asking)
    return (
      <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
        Ask the agents again for all {n(all)} compared capabilities? It uses tokens for each.
        <Button
          size="xs"
          onClick={() => {
            setAsking(false);
            run.mutate();
          }}
        >
          Recompare all
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </span>
    );
  return (
    <Button
      size={capabilityId ? "xs" : "sm"}
      variant="outline"
      disabled={busy || run.isPending}
      title="Asks the agents again even where answers are saved: use it after the compare itself changed. Stops at the first one that fails."
      onClick={() => (capabilityId ? run.mutate() : setAsking(true))}
      data-testid="studio-parity-recompare"
    >
      <RotateCcw /> {capabilityId ? "Recompare this capability" : "Recompare"}
    </Button>
  );
}
