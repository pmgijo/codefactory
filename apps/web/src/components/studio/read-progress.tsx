import type { StudioCurrentApp, StudioProgress, StudioView } from "@codefactory/contracts";
import { Check, CircleCheck, CircleX, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

const share = (p: StudioProgress | null | undefined) =>
  p && p.total > 0 ? Math.min(1, p.done / p.total) : 0;

function Bar({ at, label, className }: { at: number; label: string; className?: string }) {
  const pct = Math.round(at * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("h-1.5 overflow-hidden rounded-full bg-muted", className)}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-500"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

type State = "waiting" | "reading" | "done" | "failed" | "unread";
type Scan = StudioView["legacy"]["scans"][number];

/** Marked as being read all at once, a module only counts as read once its own turn came. */
const stateOf = (scan: Scan | undefined, read: boolean): State =>
  scan?.status === "scanning"
    ? scan.progress
      ? "reading"
      : "waiting"
    : scan?.status === "failed"
      ? "failed"
      : read
        ? "done"
        : "unread";

const ORDER: State[] = ["failed", "reading", "waiting", "unread", "done"];
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

function StateIcon({ state }: { state: State }) {
  if (state === "reading")
    return <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />;
  if (state === "done")
    return <CircleCheck className="size-3.5 shrink-0 text-status-done" aria-hidden />;
  if (state === "failed")
    return <CircleX className="size-3.5 shrink-0 text-status-failed" aria-hidden />;
  return (
    <span
      className={cn(
        "size-3.5 shrink-0 rounded-full border border-muted-foreground/50",
        state === "waiting" && "border-dashed",
      )}
    />
  );
}

/**
 * Reading the old app's code, module by module: how much is read, and for each module whether it
 * waits, is being read, is done or failed, with what was found in it. Open while there is
 * something to follow; folded to one line once everything is read.
 */
export function ModuleProgress({ projectId, view }: { projectId: string; view: StudioView }) {
  const [opened, setOpened] = useState<boolean | null>(null);
  const scan = useStudioAction(projectId, (c, id, module: string) =>
    c.studio.scanLegacy(id, module),
  );
  const { modules, scans, inventory } = view.legacy;
  const rows = modules
    .map((name) => {
      const last = scans.find((s) => s.module === name);
      const found = inventory.find((i) => i.module === name);
      return { name, last, found, state: stateOf(last, Boolean(found)) };
    })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const n = (s: State) => rows.filter((r) => r.state === s).length;
  const working = n("reading") + n("waiting") > 0;
  if (rows.length === 0) return null;
  // A module nobody asked to read (an area needs only some) doesn't hold the bar back.
  const asked = rows.length - n("unread");
  const at =
    (n("done") +
      rows.reduce((sum, r) => sum + (r.state === "reading" ? share(r.last?.progress) : 0), 0)) /
    Math.max(1, asked);
  const open = opened ?? (working || n("failed") > 0);
  const line = [
    `${n("done")} of ${plural(working ? asked : rows.length, "module")} read`,
    n("reading") && `${n("reading")} being read`,
    n("waiting") && `${n("waiting")} waiting`,
    n("failed") && `${n("failed")} failed`,
  ].filter(Boolean);
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      data-testid="studio-module-progress"
    >
      <header className="space-y-2 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          <h3 className="font-medium">Modules</h3>
          <span
            className="min-w-0 flex-1 text-2xs text-muted-foreground tabular-nums"
            role="status"
          >
            {line.join(" · ")}
          </span>
          <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpened(!open)}>
            {open ? "Hide" : "Show"}
          </Button>
        </div>
        {working && <Bar at={at} label="Old app's code read" />}
      </header>
      {open && (
        <ul className="max-h-96 overflow-y-auto border-t border-border scroll-thin">
          {rows.map(({ name, last, found, state }) => (
            <li
              key={name}
              className="flex min-h-9 items-center gap-2.5 border-b border-border/60 px-4 py-1 text-xs last:border-b-0"
              data-state={state}
            >
              <StateIcon state={state} />
              <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                <span className="block truncate font-mono sm:w-2/5" title={name}>
                  {name === "." ? "Whole app" : name}
                </span>
                <span
                  className={cn(
                    "block min-w-0 truncate text-2xs text-muted-foreground tabular-nums sm:flex-1",
                    state === "failed" && "text-status-failed",
                  )}
                  title={state === "failed" ? (last?.error ?? "") : undefined}
                >
                  {state === "failed"
                    ? last?.error || "Couldn't be read"
                    : state === "waiting"
                      ? "Waiting its turn"
                      : state === "reading"
                        ? last?.progress && last.progress.done >= last.progress.total
                          ? "Matching what it does to the new app"
                          : `Reading: ${last?.progress?.done ?? 0} of ${plural(last?.progress?.total ?? 0, "part")}`
                        : found
                          ? [
                              plural(found.features.length, "feature"),
                              plural(
                                found.features.reduce((sum, f) => sum + f.rules.length, 0),
                                "rule",
                              ),
                              plural(
                                found.contracts.length,
                                "call to other systems",
                                "calls to other systems",
                              ),
                            ].join(" · ")
                          : "Not read yet"}
                </span>
              </span>
              <span className="flex w-20 shrink-0 justify-end">
                {state === "reading" ? (
                  <Bar at={share(last?.progress)} label={`${name} read`} className="w-full" />
                ) : (
                  state !== "waiting" && (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={scan.isPending}
                      onClick={() => scan.mutate(name)}
                    >
                      {state === "failed" ? "Try again" : found ? "Read again" : "Read"}
                    </Button>
                  )
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const STAGES = ["Open its pages", "List what people do", "Check against the new app"] as const;

/** Reading the old app's website: its three stages, how far the current one is, and what it does. */
export function SiteProgress({ app }: { app: StudioCurrentApp }) {
  const now = app.status === "comparing" ? 2 : app.pages.length > 0 ? 1 : 0;
  const { progress } = app;
  return (
    <section
      className="space-y-2.5 rounded-lg border border-border bg-card px-4 py-3"
      data-testid="studio-site-progress"
    >
      <ol className="grid gap-x-4 gap-y-2 sm:grid-cols-3">
        {STAGES.map((s, i) => (
          <li
            key={s}
            aria-current={i === now ? "step" : undefined}
            className={cn(
              "flex items-center gap-2 text-xs",
              i === now ? "font-medium" : "text-muted-foreground",
            )}
          >
            {i < now ? (
              <Check className="size-3.5 shrink-0 text-status-done" />
            ) : i === now ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
            ) : (
              <span className="size-3.5 shrink-0 rounded-full border border-dashed border-muted-foreground/50" />
            )}
            <span className="min-w-0 flex-1 truncate">{s}</span>
            {i === now && progress && progress.total > 0 && (
              <span className="text-2xs font-normal text-muted-foreground tabular-nums">
                {progress.done} of {progress.total}
              </span>
            )}
          </li>
        ))}
      </ol>
      <Bar at={(now + share(progress)) / STAGES.length} label="Old app's website read" />
      <p className="text-2xs text-muted-foreground" role="status">
        {app.step ?? "Working"}
      </p>
    </section>
  );
}
