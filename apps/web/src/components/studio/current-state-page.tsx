import type { StudioAppProfile, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { Check, CircleX, Layers, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { isLarge } from "./area-rows";
import { CurrentStateFacts, CurrentStateResults } from "./current-state-results";
import { LegacyTab } from "./legacy-tab";
import { SiteChecklist } from "./site-checklist";
import { ProjectType, StartQuestion } from "./start-question";
import { StepMark } from "./step-mark";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";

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
        ? "Reading…"
        : cb?.status === "done"
          ? cb.scope === "areas"
            ? "Read the rest"
            : "Refresh"
          : cb
            ? "Try again"
            : "Read the code"}
    </Button>
  );
}

export function CurrentStatePage({ projectId, view }: { projectId: string; view: StudioView }) {
  const { doc } = view;
  const cb = doc.codebase;
  const older = doc.sources.some((s) => s.kind === "legacy" || s.kind === "site");
  const modernise = doc.start === "modernise" || older;
  const [picked, setPicked] = useState<"code" | "older" | null>(null);
  const tab = !modernise ? "code" : (picked ?? "older");
  const ask = !doc.start && !cb && !older;
  return (
    <>
      <StudioHeader projectId={projectId} view={view} page="current" title="What exists today">
        {!ask && <ProjectType projectId={projectId} view={view} />}
        {cb && !ask && tab === "code" && <MapCodebaseButton projectId={projectId} view={view} />}
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page="current">
        {!ask && tab === "code" && <CurrentStateFacts view={view} />}
      </StudioGuide>
      {!ask && modernise && (
        <div
          className="mx-5 mt-3 flex shrink-0 gap-0.5 self-start rounded-lg border border-border bg-muted p-0.5"
          role="tablist"
        >
          {(
            [
              ["older", "Live app"],
              ["code", "New version"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setPicked(key)}
              className={cn(
                "flex h-6 items-center rounded-[5px] px-2.5 text-xs text-muted-foreground hover:text-foreground",
                tab === key &&
                  "bg-background font-medium text-foreground shadow-sm ring-1 ring-border",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {ask ? (
          <StartQuestion projectId={projectId} view={view} />
        ) : tab === "older" ? (
          <OlderApp projectId={projectId} view={view} />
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

/** The live app: its checklist when it's a website, its mapped code when it's a repository. */
function OlderApp({ projectId, view }: { projectId: string; view: StudioView }) {
  const code = view.doc.sources.some((s) => s.kind === "legacy");
  const needsMap = view.code.real && !view.doc.codebase;
  return (
    <>
      {(view.doc.currentApp || code) && needsMap && (
        <div className="flex items-center gap-3 px-5 pt-4 text-xs">
          <p className="min-w-0 flex-1 text-muted-foreground">
            To compare, Studio also needs to read the new version's code.
          </p>
          <MapCodebaseButton projectId={projectId} view={view} />
        </div>
      )}
      {view.doc.currentApp && <SiteChecklist projectId={projectId} view={view} />}
      {(code || !view.doc.currentApp) && <LegacyTab projectId={projectId} view={view} />}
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
        {view.code.sourceFiles === 1 ? "file" : "files"}, so nothing is built yet. The gap analysis
        treats every capability as new. Once real code is here, this step offers to map it.
      </p>
    </div>
  );
}

/** Roughly how long a first reading takes, from how much there is to read. */
export const readTime = (files: number) =>
  files < 200 ? "about 2 minutes" : files < 1_500 ? "about 5 minutes" : "10 minutes or more";

function FirstTime({ projectId, view }: { projectId: string; view: StudioView }) {
  const map = useStudioCommand(projectId, (c, id) => c.studio.mapCodebase(id));
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-12">
      <div className="flex flex-col items-center gap-2 text-center">
        <h3 className="text-base font-semibold">Read what the code already does</h3>
        <p className="text-xs text-muted-foreground">
          Agents read all {view.code.sourceFiles.toLocaleString()} source files:{" "}
          {readTime(view.code.sourceFiles)}. After that, Refresh reads only what changed. It keeps
          short summaries and file references, never copies of your code.
        </p>
        <Button className="mt-1" disabled={map.isPending} onClick={map.mutate}>
          {map.isPending ? <Loader2 className="animate-spin" /> : <Layers />}
          Read the code
        </Button>
        {isLarge(view) && (
          <p className="text-xs text-muted-foreground">
            A codebase this size takes a while to read whole.{" "}
            <Link
              to="/projects/$projectId/studio"
              params={{ projectId }}
              search={{ page: "synthesize" }}
              className="font-medium text-primary hover:underline"
            >
              Work through it one area at a time
            </Link>{" "}
            instead.
          </p>
        )}
      </div>
      <h4 className="pt-2 text-xs font-medium">How it works</h4>
      <ol className="flex flex-col gap-2 text-xs">
        {[
          [
            "Finds the parts",
            "Apps and packages of a monorepo, modules, or parts of one large codebase.",
          ],
          [
            "Reads every file",
            "Agents list what each part does and what in it is unfinished, with file and line.",
          ],
          [
            "Rolls them up",
            "Into one map of what works and what doesn't yet, that you can browse here.",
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
            <span className="min-w-0 flex-1 truncate" title={p.module}>
              {p.module === "." ? "Whole repository" : p.module}
            </span>
            {p.status === "done" && p.codeFiles > 0 && (
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {p.filesRead} of {p.codeFiles} files
              </span>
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
