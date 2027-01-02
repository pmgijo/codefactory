import type { StudioView } from "@codefactory/contracts";
import { GitCompareArrows, Layers, Loader2, RefreshCw } from "lucide-react";
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { useRepoName } from "./app-tabs";
import { oldAppLine } from "./old-app-map";
import { OldAppFiltered } from "./old-app-parked";
import { ModuleProgress } from "./read-progress";
import { AddSource } from "./sources-page";

/**
 * The old app's code in What exists: add it, read all its modules, and see what it does as a map
 * of its modules and features. Matching it to the new app and comparing the two live in Parity.
 */
export function LegacyTab({ projectId, view }: { projectId: string; view: StudioView }) {
  const source = view.doc.sources.find((s) => s.kind === "legacy");
  if (!source) return <AddLegacy projectId={projectId} />;
  const { modules, scans, inventory } = view.legacy;
  const reading = scans.filter((s) => s.status === "scanning").length;
  const read = inventory.length;
  const check = view.doc.legacyCheck;
  const checking = check?.status === "checking";
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-legacy-tab">
      <Pair projectId={projectId} view={view} old={source.url || source.path} />
      <div
        className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-4 py-2"
        data-testid="studio-old-status"
      >
        <span className="text-xs font-medium">
          {checking
            ? "Checking what changed"
            : reading > 0
              ? "Reading the old app"
              : read === 0
                ? "Read the old app"
                : read < modules.length
                  ? `Old app: ${read} of ${modules.length} modules read`
                  : "Old app read"}
        </span>
        <span className="min-w-0 flex-1 text-2xs text-muted-foreground">
          {checking
            ? `${check?.step ?? "Checking what changed"}. After a restart every file is looked at once, so this takes a while on a large app; nothing is read again unless it changed.`
            : read === 0 && reading === 0
              ? "Reads every module into its features, business rules, data fields and calls to other systems."
              : [
                  oldAppLine(view),
                  check?.status === "done" && check.changed === 0 && reading === 0
                    ? "nothing changed since the last read"
                    : check?.status === "done" && check.step
                      ? check.step
                      : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
        </span>
        <MapButton projectId={projectId} busy={reading > 0 || checking} again={read > 0} />
      </div>
      <ModuleProgress projectId={projectId} view={view} />
      <OldAppFiltered projectId={projectId} view={view} />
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
