import type { StudioDebateTurn, StudioScan } from "@codefactory/contracts";
import { Check, CircleX, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DEBATER_LABEL } from "./synth-bits";
import { Elapsed } from "./work-progress";

/** Entries shown until the whole log is opened. */
const LATEST = 6;

const DOES: Record<StudioDebateTurn["step"], string> = {
  draft: "drafts",
  critique: "reviews",
  revise: "revises",
  respond: "answers the revision",
  agree: "settles",
  check: "checks the code",
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** The latest first, by when each last changed: it started, or it ended. */
const latestFirst = (turns: StudioDebateTurn[]) =>
  [...turns].sort((a, b) => (b.endedAt ?? b.at).localeCompare(a.endedAt ?? a.at));

/** The live log of a running gap analysis: each piece of work as it starts, and how it ended. */
export function RunLog({ run }: { run: StudioScan }) {
  const [open, setOpen] = useState(false);
  if (run.debate.length === 0) return null;
  const all = latestFirst(run.debate);
  return (
    <section
      aria-label="Live log"
      className="max-w-3xl overflow-clip rounded-md border border-border bg-card"
      data-testid="studio-run-log"
    >
      <header className="flex items-center gap-2 border-b border-border py-0.5 pr-1 pl-2.5">
        <h4 className="flex-1 text-2xs font-medium">Live log</h4>
        {all.length > LATEST && (
          <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show latest" : `Show all ${all.length}`}
          </Button>
        )}
      </header>
      <ol className={open ? "max-h-72 overflow-y-auto py-1 scroll-thin" : "py-1"}>
        {(open ? all : all.slice(0, LATEST)).map((t) => (
          <li key={t.id} className="flex items-center gap-2 px-2.5 py-0.5 text-2xs">
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {time(t.endedAt ?? t.at)}
            </span>
            {t.status === "running" ? (
              <Loader2 className="size-3 shrink-0 animate-spin text-status-running" />
            ) : t.status === "failed" ? (
              <CircleX className="size-3 shrink-0 text-status-failed" />
            ) : (
              <Check className="size-3 shrink-0 text-status-done" />
            )}
            <span className="min-w-0 flex-1 truncate" title={t.line || undefined}>
              {t.capabilityId ? t.about : "The map of gaps"}
              <span className="text-muted-foreground">
                {" · "}
                {DEBATER_LABEL[t.who]} {DOES[t.step]}
                {t.status !== "running" && t.line && `: ${t.line}`}
              </span>
            </span>
            {t.status === "running" ? (
              <Elapsed since={t.at} className="shrink-0 text-muted-foreground" />
            ) : (
              t.endedAt && (
                <Elapsed
                  since={t.at}
                  until={t.endedAt}
                  className="shrink-0 text-muted-foreground"
                />
              )
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
