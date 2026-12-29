import type { StudioChecklistItem, StudioCurrentApp, StudioView } from "@codefactory/contracts";
import {
  Check,
  CircleDashed,
  CircleHelp,
  CircleX,
  ExternalLink,
  GitCompareArrows,
  RefreshCw,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { SiteProgress } from "./read-progress";
import { time } from "./source-rows";
import { SplitBar, StatChips, type StatTone, TONE } from "./stat-chips";

/**
 * The modernisation checklist: what people do in the old app, each checked against this
 * repository's code, and in one line whether they could switch over yet.
 */

type Filter = "missing" | "partial" | "unsure" | "working" | "dropped";

const STATE: Record<Filter, { label: string; icon: typeof Check; tone: StatTone; what: string }> = {
  missing: {
    label: "Missing",
    icon: CircleX,
    tone: "missing",
    what: "The new app doesn't do these yet.",
  },
  partial: {
    label: "Partly there",
    icon: CircleDashed,
    tone: "partial",
    what: "Some of it works; each line says what doesn't.",
  },
  unsure: {
    label: "Check yourself",
    icon: CircleHelp,
    tone: "ask",
    what: "The code didn't settle these either way. They never become work by themselves.",
  },
  working: {
    label: "Working",
    icon: Check,
    tone: "done",
    what: "The new app already does these.",
  },
  dropped: {
    label: "Left out",
    icon: CircleX,
    tone: "quiet",
    what: "You chose not to carry these over.",
  },
};

const ORDER: Filter[] = ["missing", "partial", "unsure", "working", "dropped"];

const inFilter = (i: StudioChecklistItem, f: Filter) =>
  f === "dropped" ? i.dropped : !i.dropped && i.state === f;

/** Whether people could move over yet, in one line. */
export function switchLine(app: StudioCurrentApp): string {
  const kept = app.items.filter((i) => !i.dropped);
  const n = (f: Filter) => kept.filter((i) => i.state === f).length;
  const gaps = n("missing") + n("partial");
  if (kept.length === 0) return "";
  if (gaps === 0 && n("unsure") === 0)
    return "Everything people do today works. Ready to switch over.";
  if (gaps === 0) return `No gaps found. Check ${n("unsure")} yourself before switching over.`;
  return `Not ready to switch over: ${gaps} of ${kept.length} things people do today ${gaps === 1 ? "is" : "are"} missing or only partly there.`;
}

function Item({ projectId, item }: { projectId: string; item: StudioChecklistItem }) {
  const drop = useStudioAction(projectId, (c, id, dropped: boolean) =>
    c.studio.dropChecklistItem(id, item.id, dropped),
  );
  const state = item.dropped ? "dropped" : item.state;
  const Icon = state ? STATE[state].icon : null;
  const tone = state ? TONE[STATE[state].tone].text : "";
  return (
    <li
      className="flex flex-col gap-3 px-4 py-2.5 transition-colors hover:bg-accent/30 sm:flex-row sm:items-start"
      data-testid="studio-checklist-item"
    >
      {Icon && <Icon className={cn("mt-0.5 hidden size-4 shrink-0 sm:block", tone)} />}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{item.name}</p>
        <p className="max-w-5xl text-xs leading-relaxed text-muted-foreground">
          {item.note || item.detail}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 text-2xs text-muted-foreground">
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-foreground/80 underline-offset-2 hover:text-foreground hover:underline"
            >
              See it in the old app <ExternalLink className="size-2.5" />
            </a>
          )}
          {item.at[0] && (
            <span className="min-w-0 truncate font-mono" title={item.at.join("\n")}>
              {item.at[0]}
            </span>
          )}
        </p>
      </div>
      {item.state !== "working" && item.state !== null && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 self-start"
          disabled={drop.isPending}
          onClick={() => drop.mutate(!item.dropped)}
          title={
            item.dropped
              ? "Carry it over after all"
              : "Not needed in the new app: it won't count as a gap"
          }
        >
          {item.dropped ? "Bring back" : "Leave out"}
        </Button>
      )}
    </li>
  );
}

export function SiteChecklist({ projectId, view }: { projectId: string; view: StudioView }) {
  const app = view.doc.currentApp;
  const compare = useStudioCommand(projectId, (c, id) => c.studio.compareCurrentApp(id));
  const reread = useStudioAction(projectId, (c, id, sourceId: string) =>
    c.studio.readEvidence(id, sourceId),
  );
  const [picked, setPicked] = useState<Filter | null>(null);
  if (!app) return null;
  const busy = app.status === "reading" || app.status === "comparing";
  const settled = app.items.some((i) => i.state);
  const counts = ORDER.map((f) => ({ f, n: app.items.filter((i) => inFilter(i, f)).length }));
  const at = picked ?? counts.find((c) => c.n > 0)?.f ?? "missing";
  const mapped = view.doc.codebase?.status === "done";
  return (
    <div className="space-y-3 px-5 py-3" data-testid="studio-site-checklist">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a
          href={app.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
        >
          {new URL(app.url).host} <ExternalLink className="size-3" />
        </a>
        <span className="text-2xs text-muted-foreground">
          {app.pages.length > 0 &&
            `${app.pages.length} pages read of ${app.found.toLocaleString()} found; the rest are more of the same kinds`}
          {app.comparedAt && ` · compared ${time(app.comparedAt)}`}
        </span>
        {!busy && (
          <span className="flex gap-2 sm:ml-auto">
            <Button
              size="sm"
              variant="outline"
              disabled={reread.isPending}
              onClick={() => reread.mutate(app.sourceId)}
            >
              <RefreshCw /> Read the site again
            </Button>
            {app.items.length > 0 && mapped && (
              <Button
                size="sm"
                variant="outline"
                disabled={compare.isPending}
                onClick={compare.mutate}
              >
                <GitCompareArrows /> {settled ? "Compare again" : "Compare"}
              </Button>
            )}
          </span>
        )}
      </div>
      {busy && <SiteProgress app={app} updatedAt={view.doc.updatedAt} />}
      {app.error && <p className="text-xs text-status-failed">{app.error}</p>}
      {settled && !busy && (
        <p className="text-sm font-medium" data-testid="studio-switch-line">
          {switchLine(app)}
        </p>
      )}
      {app.items.length > 0 && !settled && (
        <section className="overflow-clip rounded-lg border border-border bg-card">
          <p className="border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
            {app.items.length} things people do in the old app.{" "}
            {mapped
              ? "Each is now checked against the new app's code."
              : view.code.real
                ? "They are compared as soon as the new app's code is read."
                : "The new app has no code yet, so the gap analysis plans all of them as work to do."}
          </p>
          <ul className="divide-y divide-border/60">
            {app.items.map((i) => (
              <Item key={i.id} projectId={projectId} item={i} />
            ))}
          </ul>
        </section>
      )}
      {settled && (
        <section className="overflow-clip rounded-lg border border-border bg-card">
          <SplitBar
            className="rounded-none"
            label={counts.map((c) => `${STATE[c.f].label} ${c.n}`).join(", ")}
            parts={[...counts]
              .reverse()
              .filter((c) => c.f !== "dropped")
              .map((c) => ({ key: c.f, n: c.n, tone: STATE[c.f].tone }))}
          />
          <div className="border-b border-border px-2 py-1.5">
            <StatChips
              label="Checklist"
              at={at}
              onPick={setPicked}
              stats={counts
                .filter((c) => c.n > 0)
                .map(({ f, n }) => ({
                  key: f,
                  n,
                  label: STATE[f].label,
                  tone: STATE[f].tone,
                  icon: STATE[f].icon,
                  hint: STATE[f].what,
                }))}
            />
          </div>
          <ul className="divide-y divide-border/60">
            {app.items
              .filter((i) => inFilter(i, at))
              .map((i) => (
                <Item key={i.id} projectId={projectId} item={i} />
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}
