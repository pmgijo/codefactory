import type { StudioAppProfile, StudioCodeItem, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, CircleX, Layers, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { time } from "./source-rows";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { usageText } from "./synth-bits";

/**
 * Current state: what the existing code already does, mapped once. One agent per unit (an app,
 * a package, a module) writes its profile with file:line references, a roll-up turns them into a
 * map of what is built, and Refresh redoes only the units whose files changed. Synthesis builds
 * on it. With no real code in the repository yet, the step isn't needed.
 */

type Tab = "built" | "units";
const TAB =
  "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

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
  const [tab, setTab] = useState<Tab>("built");
  return (
    <>
      <StudioHeader title="Current state" detail="What the existing code already does">
        {cb && <MapCodebaseButton projectId={projectId} view={view} />}
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page="current" />
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {!view.code.real && !cb ? (
          <NotNeeded projectId={projectId} view={view} />
        ) : !cb ? (
          <FirstTime projectId={projectId} view={view} />
        ) : (
          <>
            <Summary view={view} />
            {cb.status === "indexing" && <Progress view={view} />}
            {cb.status !== "indexing" && (
              <>
                <div className="flex items-center gap-1 border-b border-border px-4 py-1">
                  {(
                    [
                      [
                        "built",
                        "What's built",
                        cb.asIs.reduce((n, d) => n + d.capabilities.length, 0),
                      ],
                      ["units", "Units", view.doc.appProfiles.length],
                    ] as const
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTab(key)}
                      className={cn(TAB, tab === key && "bg-accent font-medium text-foreground")}
                    >
                      {label}
                      {count ? (
                        <span className="ml-1.5 text-2xs text-muted-foreground">{count}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
                {tab === "built" ? (
                  <Built view={view} />
                ) : (
                  <Units profiles={view.doc.appProfiles} />
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

function NotNeeded({ projectId, view }: { projectId: string; view: StudioView }) {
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
      <Link
        to="/projects/$projectId/studio"
        params={{ projectId }}
        search={{ page: "vision" }}
        className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
      >
        Next: Vision <ArrowRight className="size-3" />
      </Link>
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
          This repository has {view.code.sourceFiles.toLocaleString()} source files. Mapping them
          first means synthesis knows what is built and only plans what is missing.
        </p>
        <Button size="sm" className="mt-1" disabled={map.isPending} onClick={map.mutate}>
          {map.isPending ? <Loader2 className="animate-spin" /> : <Layers />}
          Map existing code
        </Button>
        <p className="text-2xs text-muted-foreground">
          Runs once. Afterwards Refresh, at the top right, maps only what changed.
        </p>
      </div>
      <h4 className="pt-2 text-2xs font-medium text-muted-foreground">How it works</h4>
      <ol className="flex flex-col gap-2 text-xs">
        {[
          [
            "Finds the units",
            "Apps and packages of a monorepo, modules, or parts of one large codebase.",
          ],
          [
            "One agent per unit, a few at a time",
            "Each lists what its unit does: features, screens, endpoints, data and outside systems, with file and line.",
          ],
          [
            "Rolls them up",
            "Into one map of what is built, across units, that you can browse here.",
          ],
          [
            "Kept, and refreshed only where code changed",
            "Adding sources never maps the code again. Refresh redoes only changed and new units.",
          ],
        ].map(([title, line], i) => (
          <li key={title} className="flex gap-3 rounded-md border border-border px-3 py-2">
            <span className="text-muted-foreground tabular-nums">{i + 1}</span>
            <span>
              <span className="font-medium">{title}</span>
              <span className="text-muted-foreground"> · {line}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="text-2xs text-muted-foreground">
        It keeps short summaries and file references, never copies of your code.
      </p>
    </div>
  );
}

function Summary({ view }: { view: StudioView }) {
  const cb = view.doc.codebase;
  if (!cb) return null;
  const cells: [string, string][] = [
    ["Units", `${cb.units}${cb.how ? ` · ${cb.how}` : ""}`],
    [
      "Last mapped",
      cb.finishedAt ? time(cb.finishedAt) : cb.status === "indexing" ? "Mapping now" : "Not yet",
    ],
    ["This time", `${cb.refreshed} mapped · ${cb.reused} unchanged, reused`],
    ["Cost", usageText(cb.usage)],
  ];
  return (
    <div className="border-b border-border">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 px-5 py-3 md:grid-cols-4">
        {cells.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-2xs text-muted-foreground">{label}</dt>
            <dd className="truncate text-xs">{value}</dd>
          </div>
        ))}
      </dl>
      {cb.error && (
        <p className="flex items-center gap-1.5 px-5 pb-3 text-xs text-status-failed">
          <CircleX className="size-3.5 shrink-0" /> {cb.error}
        </p>
      )}
      {!view.code.real && (
        <p className="px-5 pb-3 text-2xs text-muted-foreground">
          The repository no longer looks like it has real code, so synthesis treats everything as
          new.
        </p>
      )}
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
      <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
        {view.doc.appProfiles.map((p) => (
          <li
            key={p.module}
            className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs"
          >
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

function Built({ view }: { view: StudioView }) {
  const asIs = view.doc.codebase?.asIs ?? [];
  if (asIs.length === 0) {
    return (
      <p className="px-5 py-8 text-xs text-muted-foreground">
        No map of what is built yet. Refresh tries again.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-5 px-5 py-4">
      {asIs.map((d) => (
        <section key={d.name}>
          <h3 className="mb-1.5 text-2xs font-medium text-muted-foreground uppercase tracking-wide">
            {d.name}
          </h3>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {d.capabilities.map((c) => (
              <li key={c.name} className="flex flex-col gap-0.5 px-3 py-2">
                <span className="text-xs font-medium">{c.name}</span>
                {c.summary && <span className="text-xs text-muted-foreground">{c.summary}</span>}
                <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
                  {c.units.length > 0 && <span>In {c.units.join(", ")}</span>}
                  {c.at.map((a) => (
                    <code key={a} className="font-mono">
                      {a}
                    </code>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Units({ profiles }: { profiles: StudioAppProfile[] }) {
  const [open, setOpen] = useState<string | null>(
    profiles.length === 1 ? (profiles[0]?.module ?? null) : null,
  );
  return (
    <ul className="flex flex-col divide-y divide-border">
      {profiles.map((p) => (
        <li key={p.module}>
          <button
            type="button"
            onClick={() => setOpen(open === p.module ? null : p.module)}
            className="flex w-full items-center gap-2 px-5 py-2 text-left hover:bg-accent/50"
            aria-expanded={open === p.module}
          >
            <UnitIcon status={p.status} />
            <span className="w-48 shrink-0 truncate text-xs font-medium">
              {p.module === "." ? "Whole repository" : p.module}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {p.status === "failed" ? (p.error ?? "Couldn't be mapped") : p.purpose}
            </span>
            <span className="text-2xs text-muted-foreground tabular-nums">
              {p.features.length} features · {p.files} files
            </span>
          </button>
          {open === p.module && <UnitDetail p={p} />}
        </li>
      ))}
    </ul>
  );
}

function UnitDetail({ p }: { p: StudioAppProfile }) {
  const groups: [string, StudioCodeItem[]][] = [
    ["Features", p.features],
    ["Screens", p.screens],
    ["Endpoints", p.endpoints],
    ["Data", p.entities],
    ["Outside systems", p.integrations],
  ];
  return (
    <div className="grid gap-4 bg-muted/30 px-5 py-3 md:grid-cols-2">
      {groups
        .filter(([, items]) => items.length > 0)
        .map(([label, items]) => (
          <div key={label}>
            <h4 className="mb-1 text-2xs font-medium text-muted-foreground">{label}</h4>
            <ul className="flex flex-col gap-0.5">
              {items.map((i) => (
                <li key={`${i.name}${i.at}`} className="text-xs">
                  {i.name}
                  {i.at && (
                    <code className="ml-2 font-mono text-2xs text-muted-foreground">{i.at}</code>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      {p.dependsOn.length > 0 && (
        <div>
          <h4 className="mb-1 text-2xs font-medium text-muted-foreground">Uses</h4>
          <p className="text-xs">{p.dependsOn.join(", ")}</p>
        </div>
      )}
    </div>
  );
}
