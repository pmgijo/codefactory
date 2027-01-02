import {
  type CapabilityTrace,
  capabilityLegacy,
  capabilityTrace,
  type EpicLegacy,
  legacyLines,
  type StudioCapability,
  type StudioView,
  traceFileName,
  traceMarkdown,
  traceReferenceLines,
} from "@codefactory/contracts";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { RecompareButton } from "./compare-status";
import { NewInApp } from "./parity-decisions";
import { Crumbs, PARITY_LOOK } from "./parity-tab";
import { ScopeLine } from "./scope-editor";
import { time } from "./source-rows";
import { TraceSections } from "./trace-sections";

/**
 * One capability followed from the old app to the new one: its features on both sides, the rules
 * they enforce with each side's file:line, where people reach it, the data it keeps and what it
 * sends to other systems. Built from what was already read, matched and compared, so it opens at
 * once. The same trace is the file kept in the repository and part of the builder's brief, shown
 * here as the other two tabs. Every link says whether it is confirmed or a guess to check.
 */

type Tab = "trace" | "repo" | "handoff";

const TABS: { key: Tab; label: string }[] = [
  { key: "trace", label: "Trace" },
  { key: "repo", label: "Repo file" },
  { key: "handoff", label: "Builder hand-off" },
];

export function CapabilityTracePage({
  projectId,
  view,
  capability,
  area,
  onBack,
  onArea,
}: {
  projectId: string;
  view: StudioView;
  capability: StudioCapability;
  area: string;
  onBack: () => void;
  onArea: () => void;
}) {
  const [tab, setTab] = useState<Tab>("trace");
  const trace = useMemo(
    () =>
      capabilityTrace({
        capability,
        area,
        inventory: view.legacy.inventory,
        parity: view.doc.parity.find((p) => p.capabilityId === capability.id),
        evidence: view.doc.evidence,
        profiles: view.doc.appProfiles,
        asIs: view.doc.codebase?.asIs ?? [],
        sameSystems: view.doc.sameSystems,
      }),
    [view, capability, area],
  );
  const { confirmed, guess, total } = trace.links;
  const look = PARITY_LOOK[trace.parity];
  return (
    <div className="space-y-4 px-5 py-4" data-testid="studio-trace">
      <Crumbs
        items={[
          { label: "Gap analysis", onClick: onBack },
          { label: area, onClick: onArea },
          { label: capability.name },
        ]}
      />
      <header className="space-y-2">
        <p className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
          <span className={cn("size-2.5 rounded-[3px]", look.dot)} /> {look.label} · {area} ·{" "}
          {capability.state === "partial" ? "partly built" : capability.state}
        </p>
        <h2 className="text-lg font-semibold tracking-tight">{capability.name}</h2>
        {capability.summary && (
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
            {capability.summary}
          </p>
        )}
        <ScopeLine
          projectId={projectId}
          view={view}
          target={{ capabilityId: capability.id }}
          scope={capability.scope}
          label={capability.name}
        />
        {(trace.parity === "unmatched" || trace.parity === "new") && (
          <NewInApp
            projectId={projectId}
            capabilityId={capability.id}
            newInApp={capability.newInApp}
            suggest={view.doc.legacyMatch?.status === "done"}
          />
        )}
        <div className="flex flex-wrap gap-2 text-2xs">
          <Side label="Old app" value={trace.oldModules.join(", ") || "Not matched"} />
          <Side label="New app" value={trace.newUnits.join(", ") || "Not found in the code"} />
          <Side label="Compared" value={trace.comparedAt ? time(trace.comparedAt) : "Not yet"} />
          {trace.comparedAt && (
            <RecompareButton projectId={projectId} view={view} capabilityId={capability.id} />
          )}
        </div>
      </header>
      {total > 0 && (
        <section className="space-y-1.5 rounded-lg border border-border bg-card px-4 py-3">
          <p className="flex items-baseline gap-2 text-xs">
            <span className="font-medium">How much of this trace is checked</span>
            <span className="text-muted-foreground tabular-nums">
              {confirmed} of {total} links confirmed
            </span>
          </p>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-status-done"
              style={{ width: `${(confirmed / total) * 100}%` }}
            />
            <div
              className="h-full bg-status-waiting"
              style={{ width: `${(guess / total) * 100}%` }}
            />
          </div>
          <p className="text-2xs text-muted-foreground">
            <span className="text-status-done">Confirmed</span>: both sides were read and compared
            with high confidence, or a person settled it.{" "}
            <span className="text-status-waiting">Guess</span>: the agents inferred it, so check it
            before relying on it. The rest isn't compared yet: Compare with the new app checks it.
          </p>
        </section>
      )}
      <div className="flex items-center gap-3 border-b border-border">
        <div className="flex" role="tablist" aria-label="Trace views">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-xs",
                tab === t.key
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="ml-auto hidden text-2xs text-muted-foreground sm:block">
          The same trace for you, your team and the agent that builds it
        </span>
      </div>
      {tab === "trace" && <TraceSections projectId={projectId} trace={trace} />}
      {tab === "repo" && (
        <Text
          label={`.codefactory/studio/trace/${traceFileName(capability.name)}`}
          note="Written next to the app after matching and after each compare, so your team and any agent can read the trace without Studio. Guesses stay marked as guesses."
          text={traceMarkdown(trace)}
        />
      )}
      {tab === "handoff" && (
        <Text
          label="In the brief of each story that carries these features over, cut to its own features and files"
          note="Rules are things to verify, not orders: the builder builds one only if it is missing and fits the story, and the pull request lists what it didn't build or couldn't verify, with why."
          text={
            handoffText(capabilityLegacy(capability.id, view.legacy.inventory), trace) ||
            "No old-app feature is matched to this capability, so the brief adds nothing."
          }
        />
      )}
    </div>
  );
}

/** What a story's brief gets from this capability, as the builder reads it. */
function handoffText(legacy: EpicLegacy, trace: CapabilityTrace): string {
  const ref = { trace, targets: [] };
  return [...legacyLines(legacy, ref), ...traceReferenceLines(legacy, ref)].join("\n").trim();
}

function Side({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex max-w-full items-baseline gap-1.5 rounded-md border border-border bg-card px-2 py-1">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="truncate font-mono">{value}</span>
    </span>
  );
}

function Text({ label, note, text }: { label: string; note: string; text: string }) {
  return (
    <section className="space-y-2">
      <p className="text-2xs text-muted-foreground">{note}</p>
      <div className="overflow-clip rounded-lg border border-border bg-card">
        <p className="border-b border-border bg-muted/70 px-4 py-1.5 font-mono text-2xs">{label}</p>
        <pre className="max-h-[560px] overflow-auto px-4 py-3 font-mono text-2xs leading-relaxed whitespace-pre-wrap scroll-thin">
          {text}
        </pre>
      </div>
    </section>
  );
}
