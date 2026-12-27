import {
  STUDIO_CODE_SOURCE,
  type StudioEvidence,
  type StudioEvidenceRead,
  type StudioView,
} from "@codefactory/contracts";
import { Loader2, RotateCw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/**
 * The evidence layer, source by source: each claim with its kind, where in the source it came
 * from, and the capability it backs ("not on the map yet" until a synthesis places it).
 */

const KIND: Record<StudioEvidence["kind"], string> = {
  requirement: "Requirement",
  rule: "Rule",
  pain: "Pain point",
  goal: "Goal",
  fact: "Fact",
  code: "In the code",
};

/** A source's evidence status, in a few words. */
export function evidenceStatus(read: StudioEvidenceRead | null): string {
  if (!read) return "Waiting to be read";
  if (read.status === "reading") return "Reading into evidence…";
  if (read.status === "failed") return "Couldn't be read";
  return `${read.count} ${read.count === 1 ? "claim" : "claims"}`;
}

export function EvidenceList({ projectId, view }: { projectId: string; view: StudioView }) {
  const { doc } = view;
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);
  const again = useStudioAction(projectId, (c, id, s: string) => c.studio.readEvidence(id, s));
  const caps = new Map(
    doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, `${d.name} › ${c.name}`])),
  );
  const groups = [
    ...doc.sources
      .filter((s) => s.kind !== "legacy")
      .map((s) => ({ id: s.id, title: s.title, read: s.evidence })),
    { id: STUDIO_CODE_SOURCE, title: "Code", read: doc.codeEvidence },
  ];
  const unmapped = doc.evidence.filter((e) => !e.capabilityId).length;
  return (
    <div data-testid="studio-evidence">
      <div className="flex items-center gap-3 border-b border-border px-5 py-2 text-xs text-muted-foreground">
        <p className="min-w-0 flex-1">
          {doc.evidence.length} claims. Adding or changing a source only adds evidence here; the map
          changes when you synthesize.
        </p>
        <label className="flex shrink-0 items-center gap-1.5">
          <input
            type="checkbox"
            checked={onlyUnmapped}
            onChange={(e) => setOnlyUnmapped(e.target.checked)}
            className="size-3.5"
          />
          Only not on the map ({unmapped})
        </label>
      </div>
      {groups.map((g) => {
        const items = doc.evidence.filter(
          (e) => e.sourceId === g.id && (!onlyUnmapped || !e.capabilityId),
        );
        if (onlyUnmapped && items.length === 0) return null;
        return (
          <section key={g.id} className="border-b border-border">
            <header className="flex h-9 items-center gap-2 bg-muted/30 px-5 text-xs">
              <span className="font-medium">{g.title}</span>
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
                  ? "The code is read on the next synthesis."
                  : "No claims yet."}
              </p>
            ) : (
              <ul>
                {items.map((e) => (
                  <li
                    key={e.id}
                    className="flex items-start gap-2.5 border-t border-border/60 px-5 py-1.5 text-xs"
                  >
                    <span className="w-20 shrink-0 text-2xs text-muted-foreground">
                      {KIND[e.kind]}
                    </span>
                    <span className="min-w-0 flex-1">
                      {e.claim}
                      {e.location && (
                        <span className="ml-1.5 font-mono text-3xs text-muted-foreground">
                          {e.location}
                        </span>
                      )}
                    </span>
                    <span
                      className={cn(
                        "w-48 shrink-0 truncate text-right text-2xs",
                        e.capabilityId ? "text-muted-foreground" : "text-status-waiting",
                      )}
                    >
                      {e.capabilityId
                        ? (caps.get(e.capabilityId) ?? "Removed capability")
                        : "Not on the map yet"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
