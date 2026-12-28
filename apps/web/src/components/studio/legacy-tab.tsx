import type { StudioView } from "@codefactory/contracts";
import { GitCompareArrows, History, Layers, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { ParityResults, parityPercent } from "./legacy-parity";
import { AddSource } from "./sources-page";
import { StepMark } from "./step-mark";

/**
 * The legacy app, beside this app's code in Current state: add it, map all its modules, then
 * compare each capability with this app rule by rule. What doesn't match comes into Synthesize as
 * bugs, and what the legacy app does that this one doesn't, as work to carry over.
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
  const pct = parityPercent(done.flatMap((p) => p.items));
  return (
    <div className="mx-auto max-w-4xl space-y-3 p-4" data-testid="studio-legacy-tab">
      <p className="flex items-center gap-2 text-2xs text-muted-foreground">
        <History className="size-3.5" />
        <span className="truncate font-mono">{source.path}</span>
      </p>
      <ol className="overflow-clip rounded-lg border border-border bg-card">
        <Step
          n={1}
          state={mapping > 0 ? "now" : mapped > 0 ? "done" : "todo"}
          title="Map the legacy app"
          hint="Reads every module into its features, business rules, data fields and calls to other systems. Mapping again only reads modules that changed."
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
          title="Match its features to this app"
          hint="Each legacy feature is matched to a capability on this app's map. Anything that matches nothing is something this app doesn't do yet."
          value={features.length ? `${matched.length} of ${features.length} matched` : undefined}
        />
        <Step
          n={3}
          state={checking.length > 0 ? "now" : done.length > 0 ? "done" : "todo"}
          title="Compare each capability"
          hint="For each matched capability, an agent reads both apps' code and compares them rule by rule and field by field: validations, calculations, mappings, edge cases, errors and contracts. Comparing again skips what hasn't changed."
          value={
            checking.length > 0
              ? `${checking.length} in progress`
              : pct !== null
                ? `${pct}% matches`
                : undefined
          }
          action={
            <CompareButton
              projectId={projectId}
              busy={checking.length > 0}
              ready={matched.length > 0 && mapping === 0}
              again={done.length > 0}
            />
          }
        />
      </ol>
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
      <ParityResults view={view} />
      {done.length > 0 && (
        <p className="px-1 text-2xs text-muted-foreground">
          The next Synthesize turns each difference into a bug and each missing point into work to
          carry over, for you to review. Anything you retired is left out.
        </p>
      )}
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
      {busy ? "Mapping…" : again ? "Map again" : "Map legacy app"}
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
      title={ready ? undefined : "Map the legacy app and match its features first"}
    >
      {busy ? <Loader2 className="animate-spin" /> : <GitCompareArrows />}
      {busy ? "Comparing…" : again ? "Compare again" : "Compare with this app"}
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
          {loose.length} legacy {loose.length === 1 ? "feature matches" : "features match"} nothing
          on this app's map. Pick a capability, or leave it as something this app doesn't do yet.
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
    <div className="mx-auto max-w-2xl space-y-3 p-6" data-testid="studio-legacy-add">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Replacing an older app?</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Point Studio at it. It maps the legacy app's features and business rules, matches them to
          this app's capabilities, and compares the two rule by rule. Differences come back as bugs
          and anything missing as work to carry over.
        </p>
      </div>
      <div className="rounded-lg border border-border bg-card">
        <AddSource projectId={projectId} start="legacy" onDone={() => {}} />
      </div>
    </div>
  );
}
