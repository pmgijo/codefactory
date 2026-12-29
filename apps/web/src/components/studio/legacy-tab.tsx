import type { StudioView } from "@codefactory/contracts";
import { GitCompareArrows, Layers, Loader2, RefreshCw } from "lucide-react";
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { useRepoName } from "./app-tabs";
import { DownstreamSystems } from "./downstream-systems";
import { ParityResults, parityPercent } from "./legacy-parity";
import { ModuleProgress } from "./read-progress";
import { AddSource } from "./sources-page";
import { StepMark } from "./step-mark";

/**
 * The old app, beside this app's code in Current state: add it, map all its modules, then
 * compare each capability with this app rule by rule. What doesn't match comes into Synthesize as
 * bugs, and what the old app does that this one doesn't, as work to carry over.
 */
export function LegacyTab({ projectId, view }: { projectId: string; view: StudioView }) {
  const source = view.doc.sources.find((s) => s.kind === "legacy");
  if (!source) return <AddLegacy projectId={projectId} />;
  const { modules, scans, inventory } = view.legacy;
  const mapping = scans.filter((s) => s.status === "scanning").length;
  const mapped = inventory.length;
  const features = inventory.flatMap((m) => m.features).filter((f) => f.treatment !== "retire");
  const matched = features.filter((f) => f.capabilityId);
  const checking = view.doc.parity.filter((p) => p.status === "checking");
  const done = view.doc.parity.filter((p) => p.status === "done");
  // Everything compared together was started at the same moment.
  const batch = view.doc.parity.filter((p) => p.startedAt === checking[0]?.startedAt);
  const compared = { done: batch.length - checking.length, total: batch.length };
  // Nothing built yet: the old app is all there is to go by.
  const empty = !view.code.real && !view.doc.codebase;
  const pct = parityPercent(done.flatMap((p) => p.items));
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-legacy-tab">
      <Pair projectId={projectId} view={view} old={source.url || source.path} />
      {/* While it reads, what is happening comes first. */}
      {mapping > 0 && <ModuleProgress projectId={projectId} view={view} />}
      <ol className="overflow-clip rounded-lg border border-border bg-card">
        <Step
          n={1}
          state={mapping > 0 ? "now" : mapped > 0 ? "done" : "todo"}
          title="Read the old app"
          hint="Reads every module into its features, business rules, data fields and calls to other systems. Reading again only reads modules that changed."
          value={
            mapping > 0
              ? `${mapped} of ${modules.length} modules, ${mapping} in progress`
              : `${mapped} of ${modules.length} modules`
          }
          action={<MapButton projectId={projectId} busy={mapping > 0} again={mapped > 0} />}
        />
        <Step
          n={2}
          state={matched.length > 0 ? "done" : "todo"}
          title="Match its features to the new app"
          hint={
            empty
              ? "The new app has no code yet, so there is nothing to match. Everything the old app does counts as still to build."
              : "Done for you as each module is read: each feature is matched to what the new app does. Anything that matches nothing isn't in the new app yet, and you can place it yourself below."
          }
          value={features.length ? `${matched.length} of ${features.length} matched` : undefined}
        />
        <Step
          n={3}
          state={checking.length > 0 ? "now" : done.length > 0 ? "done" : "todo"}
          title="Compare each capability"
          hint={
            empty
              ? "Not needed yet. Go on to Gap analysis: it plans the work from what the old app does. Compare once some of the new app is built."
              : "For each matched capability, an agent reads both apps' code and compares them: rules, values, fields and the way through the screens. Calls to systems that aren't changing must match exactly. How data is stored isn't compared. Comparing again skips what hasn't changed."
          }
          value={
            checking.length > 0
              ? `${compared.done} of ${compared.total} compared`
              : pct !== null
                ? `${pct}% matches`
                : undefined
          }
          action={
            !empty && (
              <CompareButton
                projectId={projectId}
                busy={checking.length > 0}
                ready={matched.length > 0 && mapping === 0}
                again={done.length > 0}
              />
            )
          }
        />
      </ol>
      {mapping === 0 && <ModuleProgress projectId={projectId} view={view} />}
      {checking.length > 0 && (
        <p className="px-1 text-2xs text-muted-foreground">
          Comparing{" "}
          {checking
            .map(
              (p) =>
                view.doc.domains.flatMap((d) => d.capabilities).find((c) => c.id === p.capabilityId)
                  ?.name,
            )
            .filter(Boolean)
            .join(", ")}
          , three at a time.
        </p>
      )}
      <Unmatched projectId={projectId} view={view} />
      <DownstreamSystems projectId={projectId} view={view} />
      <ParityResults view={view} />
      {done.length > 0 && (
        <p className="px-1 text-2xs text-muted-foreground">
          The next comparison turns each difference into a bug and each missing point into work to
          carry over, for you to review. Anything you retired is left out.
        </p>
      )}
    </div>
  );
}

/** The two apps being compared: the one added here, and always the project itself. */
function Pair({ projectId, view, old }: { projectId: string; view: StudioView; old: string }) {
  const repo = useRepoName(projectId);
  const read = view.doc.codebase?.status === "done";
  const sides = [
    { label: "Old app", at: old, note: "" },
    {
      label: "New app",
      at: repo,
      note: read ? "" : view.code.real ? "Its code isn't read yet" : "No code yet",
    },
  ];
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
      data-testid="studio-app-pair"
    >
      {sides.map((s, i) => (
        <Fragment key={s.label}>
          {i > 0 && (
            <GitCompareArrows className="size-3.5 text-muted-foreground" aria-label="with" />
          )}
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="shrink-0 font-medium">{s.label}</span>
            <span className="truncate font-mono text-2xs text-muted-foreground" title={s.at}>
              {s.at}
            </span>
            {s.note && <span className="shrink-0 text-2xs text-primary">{s.note}</span>}
          </span>
        </Fragment>
      ))}
      <span className="text-2xs text-muted-foreground">The new app is always this project.</span>
    </div>
  );
}

function Step({
  n,
  state,
  title,
  hint,
  value,
  action,
}: {
  n: number;
  state: "todo" | "now" | "done";
  title: string;
  hint: string;
  value?: string;
  action?: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 border-b border-border/60 px-4 py-3 last:border-b-0">
      <StepMark n={n} state={state} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex items-baseline gap-2 text-xs">
          <span className="font-medium">{title}</span>
          {value && <span className="text-2xs text-muted-foreground tabular-nums">{value}</span>}
        </p>
        <p className="text-2xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  );
}

function MapButton({
  projectId,
  busy,
  again,
}: {
  projectId: string;
  busy: boolean;
  again: boolean;
}) {
  const map = useStudioCommand(projectId, (c, id) => c.studio.mapLegacy(id));
  return (
    <Button
      size="sm"
      variant={again ? "outline" : "default"}
      disabled={busy || map.isPending}
      onClick={map.mutate}
    >
      {busy ? <Loader2 className="animate-spin" /> : again ? <RefreshCw /> : <Layers />}
      {busy ? "Reading…" : again ? "Read again" : "Read the old app"}
    </Button>
  );
}

function CompareButton({
  projectId,
  busy,
  ready,
  again,
}: {
  projectId: string;
  busy: boolean;
  ready: boolean;
  again: boolean;
}) {
  const run = useStudioCommand(projectId, (c, id) => c.studio.runParity(id));
  return (
    <Button
      size="sm"
      variant={again ? "outline" : "default"}
      disabled={busy || !ready || run.isPending}
      onClick={run.mutate}
      title={ready ? undefined : "Read the old app and match its features first"}
    >
      {busy ? <Loader2 className="animate-spin" /> : <GitCompareArrows />}
      {busy ? "Comparing…" : again ? "Compare again" : "Compare with the new app"}
    </Button>
  );
}

/** Legacy features that match nothing here: pick where each belongs, or leave it as missing. */
function Unmatched({ projectId, view }: { projectId: string; view: StudioView }) {
  const caps = view.doc.domains.flatMap((d) =>
    d.capabilities.map((c) => ({ id: c.id, label: `${d.name} › ${c.name}` })),
  );
  const onMap = new Set(caps.map((c) => c.id));
  const loose = view.legacy.inventory.flatMap((m) =>
    m.features
      .filter((f) => f.treatment !== "retire" && !(f.capabilityId && onMap.has(f.capabilityId)))
      .map((f) => ({ m, f })),
  );
  const set = useStudioAction(
    projectId,
    (c, id, req: { featureId: string; capabilityId?: string | null; treatment?: "retire" }) =>
      c.studio.updateLegacyFeature(id, req.featureId, {
        ...(req.capabilityId !== undefined ? { capabilityId: req.capabilityId } : {}),
        ...(req.treatment ? { treatment: req.treatment } : {}),
      }),
  );
  if (loose.length === 0) return null;
  return (
    <section className="overflow-clip rounded-lg border border-border bg-card">
      <div className="flex min-h-9 items-center gap-2 border-b border-border bg-muted/70 px-4 py-1.5">
        <span className="size-2 shrink-0 rounded-full bg-primary" />
        <span className="text-xs font-semibold">Where does each of these belong?</span>
        <span className="min-w-0 truncate text-2xs text-muted-foreground">
          {loose.length} {loose.length === 1 ? "feature matches" : "features match"} nothing in the
          new app. Pick a capability, or leave it as something the new app doesn't do yet.
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {loose.map(({ m, f }) => (
          <li key={f.id} className="flex min-h-10 items-center gap-3 px-4 py-1.5 text-xs">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{f.name}</p>
              <p className="truncate text-2xs text-muted-foreground">
                {m.module}
                {f.capabilityName ? ` · looks like ${f.capabilityName}` : ""}
              </p>
            </div>
            <select
              aria-label={`Capability for ${f.name}`}
              className="h-7 max-w-64 rounded-md border border-input bg-background px-2 text-xs"
              value=""
              disabled={set.isPending}
              onChange={(e) =>
                set.mutate({ featureId: f.id, capabilityId: e.target.value || null })
              }
            >
              <option value="">Not in this app yet</option>
              {caps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground"
              disabled={set.isPending}
              onClick={() => set.mutate({ featureId: f.id, treatment: "retire" })}
              title="Leave it behind: the new app won't carry it over"
            >
              Retire
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddLegacy({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-legacy-add">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Where is the old app?</h3>
        <p className="max-w-4xl text-xs leading-relaxed text-muted-foreground">
          Give its web address, or its code: a folder on this computer or a repository link. Studio
          lists what people do in it and checks each against the new app's code, so you see what
          works, what's missing, and whether people can switch over.
        </p>
      </div>
      <div className="rounded-lg border border-border bg-card">
        <AddSource projectId={projectId} start="legacy" onDone={() => {}} />
      </div>
    </div>
  );
}
