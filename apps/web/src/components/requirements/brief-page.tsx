import type { BriefView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ResizeHandle } from "@/components/shell/resize-handle";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { ticketsLabel, useBrief, useBriefChange } from "@/lib/requirements";
import { cn } from "@/lib/utils";
import { BRAINSTORM_SHARE, useLayoutStore } from "@/stores/layout";
import { BrainstormPanel } from "./brainstorm-panel";
import { DraftView } from "./draft-view";
import { ProgressView } from "./progress-view";
import { SourcesPanel } from "./sources-panel";
import { WorkView } from "./work-view";

type Tab = "draft" | "work" | "progress";

/** Where the brief is: what the stepper marks done and which is next. */
function stages(view: BriefView) {
  const b = view.brief;
  const raised = b.workItems.some((w) => w.issues.length > 0);
  return [
    { key: "sources", label: "Sources", done: b.sources.length > 0 },
    { key: "draft", label: "Draft", done: b.draft !== null },
    { key: "review", label: "Review", done: b.approval !== null },
    { key: "scoped", label: ticketsLabel(view), done: raised },
    { key: "progress", label: "Progress", done: view.progress.some((p) => p.state === "done") },
  ];
}

function Stepper({ view }: { view: BriefView }) {
  const list = stages(view);
  const next = list.findIndex((s) => !s.done);
  return (
    <ol className="flex flex-wrap items-center gap-1" aria-label="Stages">
      {list.map((s, i) => (
        <li
          key={s.key}
          className={cn(
            "flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs",
            s.done && "bg-status-done/10 text-status-done",
            i === next && "bg-primary/10 font-medium text-primary",
            !s.done && i !== next && "bg-muted text-muted-foreground",
          )}
          aria-current={i === next ? "step" : undefined}
        >
          {s.done && <Check className="size-3" />}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

function ReviewAndBrainstorm({ view, children }: { view: BriefView; children: React.ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const share = useLayoutStore((s) => s.brainstormShare);
  const setShare = useLayoutStore((s) => s.setBrainstormShare);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={row} className="flex min-h-0 min-w-0 flex-col lg:flex-row">
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto border-border lg:border-x">
        {children}
      </main>
      <ResizeHandle
        className="hidden lg:block"
        label="Resize brainstorm panel"
        value={share * width}
        direction={-1}
        onResize={(px) => width > 0 && setShare(px / width)}
        onReset={() => setShare(BRAINSTORM_SHARE.default)}
        keyboard={{
          min: width * BRAINSTORM_SHARE.min,
          max: width * BRAINSTORM_SHARE.max,
          step: 32,
          controls: "requirements-brainstorm",
        }}
      />
      <div
        id="requirements-brainstorm"
        className="flex min-h-0 min-w-0 flex-col lg:shrink-0 lg:[width:var(--brainstorm-width)]"
        style={{ "--brainstorm-width": `${share * 100}%` } as React.CSSProperties}
      >
        <BrainstormPanel view={view} />
      </div>
    </div>
  );
}

/** One brief: its sources, the draft under review, its work and progress, and the brainstorm. */
export function BriefPage({ projectId, briefId }: { projectId: string; briefId: string }) {
  const { data: view, isLoading, error } = useBrief(projectId, briefId);
  const client = useClient();
  const [tab, setTab] = useState<Tab | null>(null);
  const draft = useBriefChange(projectId, briefId, (note: string | undefined) =>
    client.requirements.draft(projectId, briefId, note ? { note } : {}),
  );
  const breakdown = useBriefChange(
    projectId,
    briefId,
    () => client.requirements.breakdown(projectId, briefId),
    { success: "Asked the analyst to propose the tickets" },
  );
  if (isLoading) return <Skeleton className="m-6 h-64" />;
  if (error || !view) {
    return <p className="p-6 text-sm text-destructive">{String(error ?? "No such brief")}</p>;
  }
  const b = view.brief;
  const open: Tab = tab ?? (b.approval && b.workItems.length ? "work" : "draft");
  /** After approval: to the tickets, asking the analyst to propose them when there are none. */
  const toTickets = () => {
    if (!b.workItems.length && !view.working) breakdown.mutate(undefined);
    setTab("work");
  };
  const canDraft = b.sources.length > 0 && !view.working;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="brief-page">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2.5 sm:px-6">
        <Link
          to="/projects/$projectId/requirements"
          params={{ projectId }}
          className="text-muted-foreground hover:text-foreground"
          aria-label="All briefs"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <h2 className="min-w-0 truncate text-sm font-semibold">{b.title}</h2>
        <Stepper view={view} />
        <div className="ml-auto flex items-center gap-2">
          {view.working && (
            <span className="flex items-center gap-1.5 text-2xs text-status-running">
              <Loader2 className="size-3.5 animate-spin" /> Analyst working
            </span>
          )}
          <Button
            size="sm"
            variant={b.draft ? "outline" : "default"}
            disabled={!canDraft || draft.isPending}
            onClick={() => draft.mutate(undefined)}
            title={b.sources.length ? undefined : "Add a source first"}
          >
            <Sparkles /> {b.draft ? "Redraft" : "Draft requirements"}
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(200px,240px)_minmax(0,1fr)]">
        <SourcesPanel projectId={projectId} view={view} />
        <ReviewAndBrainstorm view={view}>
          <div className="flex gap-4 border-b border-border px-4 sm:px-6" role="tablist">
            {(
              [
                [
                  "draft",
                  b.draft ? `Requirements (${b.draft.requirements.length})` : "Requirements",
                ],
                [
                  "work",
                  `${ticketsLabel(view)}${b.workItems.length ? ` (${b.workItems.length})` : ""}`,
                ],
                ["progress", "Progress"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={open === key}
                onClick={() => setTab(key)}
                className={cn(
                  "-mb-px h-9 border-b-2 border-transparent text-[13px] text-muted-foreground hover:text-foreground",
                  open === key && "border-primary font-medium text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="p-4 sm:p-6">
            {open === "draft" && <DraftView projectId={projectId} view={view} onNext={toTickets} />}
            {open === "work" && <WorkView projectId={projectId} view={view} />}
            {open === "progress" && <ProgressView view={view} />}
          </div>
        </ReviewAndBrainstorm>
      </div>
    </div>
  );
}
