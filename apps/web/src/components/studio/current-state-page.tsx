import type { StudioAppProfile, StudioView } from "@codefactory/contracts";
import { Check, CircleX, Layers, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { CurrentStateFacts, CurrentStateResults } from "./current-state-results";
import { LegacyTab } from "./legacy-tab";
import { StepMark } from "./step-mark";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { usageText } from "./synth-bits";

/**
 * Current state: what the existing code already does, mapped once. One agent per unit (an app,
 * a package, a module) writes its profile with file:line references, a roll-up turns them into a
 * map of what is built, and Refresh redoes only the units whose files changed. Synthesis builds
 * on it. With no real code in the repository yet, the step isn't needed.
 */

export function MapCodebaseButton({ projectId, view }: { projectId: string; view: StudioView }) {
  const cb = view.doc.codebase;
  const mapping = cb?.status === "indexing";
  const map = useStudioCommand(projectId, (c, id) => c.studio.mapCodebase(id));
  return (
    <Button
      size="sm"
      variant={cb?.status === "done" ? "outline" : "default"}
      disabled={mapping || map.isPending}
      onClick={map.mutate}
      title="Maps only the units whose files changed since the last time, and any new ones"
    >
      {mapping ? <Loader2 className="animate-spin" /> : cb ? <RefreshCw /> : <Layers />}
      {mapping
        ? "Mapping…"
        : cb?.status === "done"
          ? "Refresh"
          : cb
            ? "Try again"
            : "Map existing code"}
    </Button>
  );
}

export function CurrentStatePage({ projectId, view }: { projectId: string; view: StudioView }) {
  const cb = view.doc.codebase;
  const [tab, setTab] = useState<"app" | "legacy">("app");
  const legacy = view.doc.sources.some((s) => s.kind === "legacy");
  return (
    <>
      <StudioHeader title="Current state">
        {cb && tab === "app" && <MapCodebaseButton projectId={projectId} view={view} />}
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page="current">
        <CurrentStateFacts view={view} />
      </StudioGuide>
      <div
        className="flex shrink-0 items-center gap-1 border-b border-border px-4 py-1.5"
        role="tablist"
      >
        {(
          [
            ["app", "This app"],
            ["legacy", legacy ? "Legacy app" : "Legacy app (optional)"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground",
              tab === key && "bg-accent font-medium text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {tab === "legacy" ? (
          <LegacyTab projectId={projectId} view={view} />
        ) : !view.code.real && !cb ? (
          <NotNeeded view={view} />
        ) : !cb ? (
          <FirstTime projectId={projectId} view={view} />
        ) : cb.status === "indexing" ? (
          <Progress view={view} />
        ) : (
          <CurrentStateResults view={view} />
        )}
      </div>
    </>
  );
}

function NotNeeded({ view }: { view: StudioView }) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-3 px-6 py-16 text-center">
      <span className="flex size-9 items-center justify-center rounded-full bg-status-done/15">
        <Check className="size-4 text-status-done" />
      </span>
      <h3 className="text-sm font-medium">Not needed: no existing code</h3>
      <p className="text-xs text-muted-foreground">
        This repository has {view.code.sourceFiles} source{" "}
        {view.code.sourceFiles === 1 ? "file" : "files"}, so nothing is built yet. Synthesis treats
        every capability as new. Once real code is here, this step offers to map it.
      </p>
    </div>
  );
}

function FirstTime({ projectId, view }: { projectId: string; view: StudioView }) {
  const map = useStudioCommand(projectId, (c, id) => c.studio.mapCodebase(id));
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-12">
      <div className="flex flex-col items-center gap-2 text-center">
        <h3 className="text-sm font-medium">Map what the code already does, once</h3>
        <p className="text-xs text-muted-foreground">
          This repository has {view.code.sourceFiles.toLocaleString()} source files. After the first
          time, Refresh maps only what changed. It keeps short summaries and file references, never
          copies of your code.
        </p>
        <Button size="sm" className="mt-1" disabled={map.isPending} onClick={map.mutate}>
          {map.isPending ? <Loader2 className="animate-spin" /> : <Layers />}
          Map existing code
        </Button>
      </div>
      <h4 className="pt-2 text-xs font-medium">How it works</h4>
      <ol className="flex flex-col gap-2 text-xs">
        {[
          [
            "Finds the parts",
            "Apps and packages of a monorepo, modules, or parts of one large codebase.",
          ],
          [
            "One agent per part, a few at a time",
            "Each lists what its part does: features, screens, endpoints, data and outside systems, with file and line.",
          ],
          [
            "Rolls them up",
            "Into one map of what is built, across parts, that you can browse here.",
          ],
        ].map(([title, line], i) => (
          <li key={title} className="flex gap-2">
            <StepMark n={i + 1} state="todo" />
            <span>
              <span className="font-medium">{title}</span>
              <span className="block text-2xs text-muted-foreground">{line}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Progress({ view }: { view: StudioView }) {
  const cb = view.doc.codebase;
  return (
    <div className="flex flex-col gap-2 px-5 py-4">
      <p className="flex items-center gap-2 text-xs">
        <Loader2 className="size-3.5 animate-spin text-primary" /> {cb?.step ?? "Working"}
      </p>
      <ul className="grid divide-y divide-border border-y border-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
        {view.doc.appProfiles.map((p) => (
          <li key={p.module} className="flex items-center gap-2 py-2 pr-4 text-xs">
            <UnitIcon status={p.status} />
            <span className="min-w-0 flex-1 truncate">
              {p.module === "." ? "Whole repository" : p.module}
            </span>
            {p.usage && (
              <span className="text-2xs text-muted-foreground">{usageText(p.usage)}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function UnitIcon({ status }: { status: StudioAppProfile["status"] }) {
  if (status === "profiling") return <Loader2 className="size-3.5 animate-spin text-primary" />;
  if (status === "failed") return <CircleX className="size-3.5 text-status-failed" />;
  return <Check className="size-3.5 text-status-done" />;
}
