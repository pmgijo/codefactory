import { STUDIO_CODE_SOURCE, type StudioEvidence, type StudioView } from "@codefactory/contracts";
import { Check, CircleX, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { evidenceStatus, liveFindings } from "./evidence-list";
import { StudioSidePanel } from "./side-panel";
import { evidenceFrom } from "./synth-bits";

/**
 * The evidence in a side panel, beside the Synthesize page: how each source's read is going, then
 * every claim grouped by the capability it backs ("not on the map yet" first), each citing where
 * it came from. Opening it leaves the run and the page as they are.
 */
export function EvidencePanel({ view, onClose }: { view: StudioView; onClose: () => void }) {
  const { doc } = view;
  const reads = [
    ...doc.sources
      .filter((s) => s.kind !== "legacy")
      .map((s) => ({ id: s.id, title: s.title, read: s.evidence })),
    { id: STUDIO_CODE_SOURCE, title: "Code", read: doc.codeEvidence },
  ];
  const caps = doc.domains.flatMap((d) =>
    d.capabilities.map((c) => ({ id: c.id, name: `${d.name} › ${c.name}` })),
  );
  const groups: { key: string; name: string; items: StudioEvidence[] }[] = [
    {
      key: "unmapped",
      name: "Not on the map yet",
      items: liveFindings(view).filter((e) => !e.capabilityId),
    },
    ...caps.map((c) => ({
      key: c.id,
      name: c.name,
      items: liveFindings(view).filter((e) => e.capabilityId === c.id),
    })),
  ].filter((g) => g.items.length > 0);
  return (
    <StudioSidePanel label="Findings" testId="studio-evidence-panel">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">
          Evidence{" "}
          <span className="ml-1 text-2xs font-normal text-muted-foreground">
            {liveFindings(view).length} findings
          </span>
        </h3>
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <ul className="border-b border-border px-4 py-2">
          {reads.map((r) => (
            <li
              key={r.id}
              className="flex items-center gap-2 py-0.5 text-xs"
              title={r.read?.error ?? undefined}
            >
              {r.read?.status === "reading" ? (
                <Loader2 className="size-3 shrink-0 animate-spin text-status-running" />
              ) : r.read?.status === "failed" ? (
                <CircleX className="size-3 shrink-0 text-status-failed" />
              ) : r.read?.status === "done" ? (
                <Check className="size-3 shrink-0 text-status-done" />
              ) : (
                <span className="size-3 shrink-0 rounded-full border border-dashed border-muted-foreground/60" />
              )}
              <span className="min-w-0 flex-1 truncate">{r.title}</span>
              <span
                className={cn(
                  "shrink-0 text-2xs",
                  r.read?.status === "failed" ? "text-status-failed" : "text-muted-foreground",
                )}
              >
                {r.id === STUDIO_CODE_SOURCE && !r.read
                  ? "Read when you synthesize"
                  : evidenceStatus(r.read)}
              </span>
            </li>
          ))}
        </ul>
        {groups.length === 0 ? (
          <p className="px-4 py-3 text-xs text-muted-foreground">
            No findings yet. Each source is read into short findings, each citing where it came
            from; they show here as they arrive.
          </p>
        ) : (
          groups.map((g) => (
            <section key={g.key} className="border-b border-border px-4 py-2">
              <h4
                className={cn(
                  "mb-1 text-2xs font-medium",
                  g.key === "unmapped" ? "text-status-waiting" : "text-muted-foreground",
                )}
              >
                {g.name} <span className="font-normal">({g.items.length})</span>
              </h4>
              <ul className="space-y-1">
                {g.items.map((e) => (
                  <li key={e.id} className="text-xs">
                    {e.claim}
                    <span className="ml-1.5 text-2xs text-muted-foreground">
                      {evidenceFrom(doc, e)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </StudioSidePanel>
  );
}
