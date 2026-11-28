import type { ContextImportState, ContextImportView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, Coins, Globe, Play, Square, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { spendText, spendTitle } from "./board";
import { budgetText } from "./resume-dialog";

export const IMPORT_STATE_LABEL: Record<ContextImportState, string> = {
  collecting: "Collecting pages",
  planning: "Planning topics",
  working: "Writing and checking",
  finished: "Finished",
  stopped: "Stopped",
  failed: "Failed",
};

const RUNNING = "bg-status-running/12 text-status-running";

export const IMPORT_STATE_TONE: Record<ContextImportState, string> = {
  collecting: RUNNING,
  planning: RUNNING,
  working: RUNNING,
  finished: "bg-muted text-muted-foreground",
  stopped: "bg-status-waiting/12 text-status-waiting",
  failed: "bg-status-failed/12 text-status-failed",
};

/** The import view's header (§12.7): the site, where the import is, its spend, Stop or Resume. */
export function ImportHeader({
  projectId,
  view,
  provider,
  working,
  needsYou,
  busy,
  onStop,
  onResume,
}: {
  projectId: string;
  view: ContextImportView;
  /** The name of the provider its agents run on ("Claude Code"). */
  provider: string;
  /** Agents at work now. */
  working: number;
  needsYou: number;
  busy: boolean;
  onStop: () => void;
  onResume: () => void;
}) {
  const imp = view.import;
  const halted = imp.state === "stopped" || imp.state === "failed";
  const running = !halted && imp.state !== "finished";
  return (
    <header
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5"
      data-testid="import-header"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
          <Globe className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-[15px] leading-tight font-semibold">Import: {imp.host}</h1>
          <div className="truncate text-2xs text-muted-foreground" title={imp.request.url}>
            {imp.pages.length} of at most {imp.request.maxPages} pages · {imp.topics.length} topics
          </div>
        </div>
      </div>
      <span
        className={cn(
          "inline-flex max-w-full min-w-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium",
          IMPORT_STATE_TONE[imp.state],
        )}
        title={imp.reason ?? undefined}
        data-testid="import-state"
      >
        <span className="shrink-0">{IMPORT_STATE_LABEL[imp.state]}</span>
        {imp.reason && <span className="truncate font-normal">· {imp.reason}</span>}
      </span>
      <span
        className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground tabular-nums"
        title={spendTitle(view.spend.total)}
        data-testid="import-spend"
      >
        <Coins className="size-3" aria-hidden />
        {spendText(view.spend.total)} of {budgetText(imp.request.budget)}
      </span>
      <span
        className="text-2xs text-muted-foreground"
        title="Chosen from the project's and the agents' provider settings when the import starts, and again when it is resumed"
        data-testid="import-provider"
      >
        on {provider}
      </span>
      {running && (
        <span className="text-2xs text-muted-foreground tabular-nums" data-testid="import-agents">
          {working} of {imp.request.maxAgents} agents at work
        </span>
      )}
      {needsYou > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full border border-status-waiting/40 bg-status-waiting/10 px-2 py-0.5 text-2xs text-status-waiting tabular-nums">
          <UserRound className="size-3" aria-hidden />
          <span className="font-semibold">{needsYou}</span> waiting on you
        </span>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-1">
        {running && (
          <Button size="sm" variant="outline" disabled={busy} onClick={onStop}>
            <Square /> Stop
          </Button>
        )}
        {halted && (
          <Button size="sm" disabled={busy} onClick={onResume}>
            <Play /> Resume
          </Button>
        )}
        <Button size="sm" variant="ghost" asChild>
          <Link to="/projects/$projectId/context" params={{ projectId }}>
            <ChevronLeft /> Context
          </Link>
        </Button>
      </div>
    </header>
  );
}
