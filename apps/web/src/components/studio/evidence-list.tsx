import {
  STUDIO_CODE_SOURCE,
  type StudioEvidence,
  type StudioEvidenceRead,
  type StudioView,
} from "@codefactory/contracts";
import { EyeOff, Loader2, RotateCcw, RotateCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/**
 * The findings, source by source: each one a plain sentence with its kind, where in the source it
 * came from, and the capability it is about ("not on the map yet" until a synthesis places it).
 * A finding can be dismissed: synthesis leaves it out, and it waits under Dismissed to restore.
 */

const KIND: Record<StudioEvidence["kind"], string> = {
  requirement: "Requirement",
  rule: "Rule",
  pain: "Pain point",
  goal: "Goal",
  fact: "Fact",
  code: "In the code",
};

/** A source's reading status, in a few words. */
export function evidenceStatus(read: StudioEvidenceRead | null): string {
  if (!read) return "Waiting to be read";
  if (read.status === "reading") return "Reading…";
  if (read.status === "failed") return "Couldn't be read";
  return `${read.count} ${read.count === 1 ? "finding" : "findings"}`;
}

/** The findings synthesis uses: everything not dismissed. */
export function liveFindings(view: StudioView): StudioEvidence[] {
  const dismissed = new Set(view.doc.dismissed);
  return view.doc.evidence.filter((e) => !dismissed.has(e.id));
}

type Filter = "all" | "unmapped" | "dismissed";
const SWITCH =
  "flex h-[26px] items-center rounded-[5px] px-2.5 text-xs text-muted-foreground hover:text-foreground";

export function EvidenceList({ projectId, view }: { projectId: string; view: StudioView }) {
  const { doc } = view;
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const again = useStudioAction(projectId, (c, id, s: string) => c.studio.readEvidence(id, s));
  const dismiss = useStudioAction(projectId, (c, id, req: { ids: string[]; dismissed: boolean }) =>
    c.studio.dismissFindings(id, req.ids, req.dismissed),
  );
  const dismissedSet = new Set(doc.dismissed);
  const caps = new Map(
    doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
  );
  const groups = [
    ...doc.sources
      .filter((s) => s.kind !== "legacy")
      .map((s) => ({ id: s.id, title: s.title, read: s.evidence })),
    { id: STUDIO_CODE_SOURCE, title: "Code", read: doc.codeEvidence },
  ];
  const live = doc.evidence.filter((e) => !dismissedSet.has(e.id));
  const unmapped = live.filter((e) => !e.capabilityId).length;
  const dismissedCount = doc.evidence.length - live.length;
  const shown = (e: StudioEvidence) =>
    filter === "dismissed"
      ? dismissedSet.has(e.id)
      : !dismissedSet.has(e.id) && (filter === "all" || !e.capabilityId);
  const set = (ids: string[], dismissed: boolean) => {
    dismiss.mutate({ ids, dismissed });
    setPicked(new Set());
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div data-testid="studio-evidence">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {live.length} {live.length === 1 ? "finding" : "findings"} that Synthesize uses
          {dismissedCount > 0 ? ` · ${dismissedCount} dismissed, not used` : ""}
        </p>
        {picked.size > 0 && (
          <Button
            size="sm"
            variant="outline"
            disabled={dismiss.isPending}
            onClick={() => set([...picked], filter !== "dismissed")}
          >
            {filter === "dismissed" ? <RotateCcw /> : <EyeOff />}
            {filter === "dismissed" ? "Restore" : "Dismiss"} {picked.size}
          </Button>
        )}
        <div
          className="flex rounded-md border border-border p-0.5"
          role="tablist"
          aria-label="Show"
        >
          {(
            [
              ["all", "All"],
              ["unmapped", `Not on the map yet (${unmapped})`],
              ["dismissed", `Dismissed (${dismissedCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => {
                setFilter(key);
                setPicked(new Set());
              }}
              className={cn(SWITCH, filter === key && "bg-accent font-medium text-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {groups.map((g) => {
        const items = doc.evidence.filter((e) => e.sourceId === g.id && shown(e));
        if (filter !== "all" && items.length === 0) return null;
        return (
          <section key={g.id} className="border-b border-border pb-1">
            <header className="flex h-10 items-center gap-2 px-5">
              <span className="text-xs font-medium">{g.title}</span>
              <span
                className={cn(
                  "flex items-center gap-1 text-2xs",
                  g.read?.status === "failed" ? "text-status-failed" : "text-muted-foreground",
                )}
                title={g.read?.error ?? undefined}
              >
                {g.read?.status === "reading" && <Loader2 className="size-3 animate-spin" />}
                {evidenceStatus(g.read)}
                {g.read?.error ? `: ${g.read.error}` : ""}
              </span>
              {g.id !== STUDIO_CODE_SOURCE && g.read?.status !== "reading" && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="ml-auto"
                  disabled={again.isPending}
                  onClick={() => again.mutate(g.id)}
                >
                  <RotateCw /> Read again
                </Button>
              )}
            </header>
            {items.length === 0 ? (
              <p className="px-5 py-2 text-2xs text-muted-foreground">
                {g.id === STUDIO_CODE_SOURCE
                  ? "Findings from the code come from Current state."
                  : "No findings yet."}
              </p>
            ) : (
              <ul>
                {items.map((e) => {
                  const off = dismissedSet.has(e.id);
                  return (
                    <li
                      key={e.id}
                      className="group mx-5 flex items-start gap-3 border-t border-border py-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select: ${e.claim}`}
                        checked={picked.has(e.id)}
                        onChange={() => toggle(e.id)}
                        className="mt-0.5 size-3.5 shrink-0"
                      />
                      <span className="w-20 shrink-0 text-2xs leading-4 text-muted-foreground">
                        {KIND[e.kind]}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1",
                          off && "text-muted-foreground line-through",
                        )}
                      >
                        {e.claim}
                        {e.location && (
                          <span className="block text-2xs text-muted-foreground no-underline">
                            {e.location}
                          </span>
                        )}
                      </span>
                      <span
                        className={cn(
                          "w-56 shrink-0 truncate text-right text-2xs leading-4 text-muted-foreground",
                          !e.capabilityId && "opacity-70",
                        )}
                      >
                        {e.capabilityId
                          ? (caps.get(e.capabilityId) ?? "Removed capability")
                          : "Not on the map yet"}
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        disabled={dismiss.isPending}
                        onClick={() => set([e.id], !off)}
                        title={
                          off ? "Use this finding again" : "Leave this finding out of Synthesize"
                        }
                      >
                        {off ? <RotateCcw /> : <EyeOff />}
                        {off ? "Restore" : "Dismiss"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
