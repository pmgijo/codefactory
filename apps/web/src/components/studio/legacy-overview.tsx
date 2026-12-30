import type { StudioView } from "@codefactory/contracts";
import { ChevronRight, History } from "lucide-react";
import { useState } from "react";
import { useStudioAction } from "@/lib/studio";
import { legacyCoverage, legacyFeatures } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";
import { CoverageLine } from "./legacy-panel";

/**
 * Above the backlog, when an old app is mapped: the whole coverage of its rules and contracts,
 * and the legacy features no capability holds yet (each a gap), to place on the map.
 */
export function LegacyOverview({ projectId, view }: { projectId: string; view: StudioView }) {
  const [open, setOpen] = useState(false);
  const place = useStudioAction(
    projectId,
    (c, id, arg: { featureId: string; capabilityId: string }) =>
      c.studio.updateLegacyFeature(id, arg.featureId, { capabilityId: arg.capabilityId }),
  );
  if (!view.legacy.sourceId || view.legacy.inventory.length === 0) return null;
  const unplaced = legacyFeatures(view).filter((r) => !r.feature.capabilityId);
  const capabilities = view.doc.domains.flatMap((d) =>
    d.capabilities.map((c) => ({ id: c.id, label: `${d.name} › ${c.name}` })),
  );
  return (
    <div
      className="shrink-0 border-b border-border px-5 py-1.5 text-xs"
      data-testid="studio-legacy-overview"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 text-left"
      >
        <ChevronRight
          className={cn("size-3 text-muted-foreground transition-transform", open && "rotate-90")}
        />
        <History className="size-3.5 text-muted-foreground" />
        <span className="font-medium">Old app</span>
        <span className="min-w-0 flex-1 truncate">
          <CoverageLine
            cov={legacyCoverage(view, null)}
            compared={view.doc.parity.some((p) => p.status === "done")}
          />
        </span>
        {unplaced.length > 0 && (
          <span className="text-2xs text-amber-400">{unplaced.length} not on the map</span>
        )}
      </button>
      {open && unplaced.length === 0 && (
        <p className="mt-1.5 pl-5 text-2xs text-muted-foreground">
          Every feature of the old app is on the map. Open a capability to carry its features over
          or retire them, rule by rule.
        </p>
      )}
      {open && unplaced.length > 0 && (
        <ul className="mt-1.5 space-y-1 pl-5">
          {unplaced.map(({ feature }) => (
            <li key={feature.id} className="flex items-center gap-2 text-2xs">
              <span className="min-w-0 flex-1 truncate">
                <span className="font-mono text-muted-foreground">{feature.id}</span> {feature.name}
                {feature.capabilityName && (
                  <span className="text-muted-foreground">
                    {" "}
                    (suggested: {feature.capabilityName})
                  </span>
                )}
              </span>
              <select
                aria-label={`Capability for ${feature.name}`}
                className="h-6 max-w-56 rounded-md border border-input bg-transparent px-1.5 text-2xs"
                value=""
                onChange={(e) =>
                  e.target.value &&
                  place.mutate({ featureId: feature.id, capabilityId: e.target.value })
                }
              >
                <option value="">Place on a capability…</option>
                {capabilities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
