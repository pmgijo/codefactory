import type { StudioCapability, StudioView } from "@codefactory/contracts";
import { ArrowLeft, Maximize2, Minus, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { capabilitySummary } from "@/lib/studio-backlog";
import { isGap, legacyFeatures } from "@/lib/studio-legacy";
import { useCanvas } from "./backlog-map";
import { CapabilityPanel } from "./capability-panel";
import {
  builtShare,
  CapabilityNode,
  CENTER,
  DomainNode,
  Edge,
  rad,
  ringFill,
  STAGE,
} from "./node-parts";

/**
 * The backlog as a graph of nodes: the product in the middle with its domains around it, each a
 * ring that fills as it is built. Opening a domain brings it forward with its capabilities on an
 * arc, the other domains along the side; a capability opens its epics and stories beside it.
 */
export function BacklogNodes({ projectId, view }: { projectId: string; view: StudioView }) {
  const domains = view.doc.domains;
  const [domainId, setDomainId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const canvas = useCanvas();
  const lookOf = (c: StudioCapability) => capabilitySummary(c, view.progress).look;
  const legacy = new Map<string, { features: number; gaps: number }>();
  for (const { feature } of legacyFeatures(view)) {
    if (!feature.capabilityId) continue;
    const was = legacy.get(feature.capabilityId) ?? { features: 0, gaps: 0 };
    legacy.set(feature.capabilityId, {
      features: was.features + 1,
      gaps: was.gaps + (isGap(feature) ? 1 : 0),
    });
  }
  const domain = domains.find((d) => d.id === domainId) ?? null;
  const all = domains.flatMap((d) => d.capabilities);
  const product = builtShare(all.map(lookOf));
  const capability = all.find((c) => c.id === selected);
  const open = (id: string) => {
    setDomainId(id);
    setSelected(null);
    canvas.reset();
  };

  let stage: ReactNode;
  if (!domain) {
    const pos = domains.map((_, i): [number, number] => {
      const a = rad(-90 + (i * 360) / Math.max(1, domains.length));
      return [CENTER.x + 345 * Math.cos(a), CENTER.y + 215 * Math.sin(a)];
    });
    stage = (
      <>
        {pos.map((p, i) => (
          <Edge key={domains[i]?.id} from={[CENTER.x, CENTER.y]} to={p} />
        ))}
        <div
          className="absolute w-[210px] rounded-lg border border-border bg-card px-3 py-2.5 text-center shadow-xl"
          style={{ left: CENTER.x, top: CENTER.y, transform: "translate(-50%, -50%)" }}
        >
          <div className="text-2xs text-muted-foreground">Product</div>
          <div className="text-sm font-semibold">{domains.length} domains</div>
          <div className="mt-2.5 flex h-1.5 overflow-hidden rounded-full bg-border">
            <span className="bg-status-done" style={{ width: `${product.built * 100}%` }} />
            <span className="bg-muted-foreground" style={{ width: `${product.partial * 100}%` }} />
          </div>
          <div className="mt-1.5 text-xs text-muted-foreground">
            <b className="text-foreground">{product.pct}%</b> of target built
          </div>
        </div>
        {domains.map((d, i) => (
          <DomainNode
            key={d.id}
            domain={d}
            looks={d.capabilities.map(lookOf)}
            x={pos[i]?.[0] ?? 0}
            y={pos[i]?.[1] ?? 0}
            onOpen={() => open(d.id)}
          />
        ))}
      </>
    );
  } else {
    const focus: [number, number] = [250, CENTER.y];
    const others = domains.filter((d) => d.id !== domain.id);
    const n = domain.capabilities.length;
    const span = n > 5 ? 150 : 130;
    const capPos = domain.capabilities.map((_, j): [number, number] => {
      const a = rad(-span / 2 + (n === 1 ? span / 2 : (j * span) / (n - 1)));
      return [focus[0] + 395 * Math.cos(a), focus[1] + 250 * Math.sin(a)];
    });
    const looks = domain.capabilities.map(lookOf);
    stage = (
      <>
        {others.map((d, i) => {
          const y = 46 + (i * 548) / Math.max(1, others.length - 1);
          return (
            <Edge key={d.id} from={[48, others.length === 1 ? CENTER.y : y]} to={focus} dashed />
          );
        })}
        {capPos.map((p, j) => (
          <Edge key={domain.capabilities[j]?.id} from={focus} to={p} />
        ))}
        {others.map((d, i) => (
          <DomainNode
            key={d.id}
            domain={d}
            looks={d.capabilities.map(lookOf)}
            x={48}
            y={others.length === 1 ? CENTER.y : 46 + (i * 548) / Math.max(1, others.length - 1)}
            small
            onOpen={() => open(d.id)}
          />
        ))}
        <div
          className="absolute flex w-[220px] flex-col items-center"
          style={{ left: focus[0], top: focus[1], transform: "translate(-50%, -66px)" }}
        >
          <span
            className="flex size-[132px] items-center justify-center rounded-full shadow-xl"
            style={{ background: ringFill(looks) }}
          >
            <span className="flex size-[116px] flex-col items-center justify-center rounded-full bg-card">
              <span className="text-xl font-bold">{builtShare(looks).pct}%</span>
              <span className="text-2xs text-muted-foreground">built</span>
            </span>
          </span>
          <span className="mt-2.5 text-sm font-semibold">{domain.name}</span>
          <span className="text-xs text-muted-foreground">{n} capabilities</span>
        </div>
        {domain.capabilities.map((c, j) => (
          <CapabilityNode
            key={c.id}
            capability={c}
            view={view}
            legacy={legacy.get(c.id)}
            x={capPos[j]?.[0] ?? 0}
            y={capPos[j]?.[1] ?? 0}
            selected={c.id === selected}
            onSelect={() => setSelected(c.id === selected ? null : c.id)}
          />
        ))}
      </>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-5">
          {domain ? (
            <Button size="xs" variant="ghost" onClick={() => setDomainId(null)}>
              <ArrowLeft /> All domains
            </Button>
          ) : (
            <span className="text-2xs text-muted-foreground">
              Open a domain to see its capabilities
            </span>
          )}
          {domain && <span className="text-xs font-medium">{domain.name}</span>}
          <div className="ml-auto flex items-center gap-0.5">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Zoom out"
              onClick={() => canvas.zoomBy(1 / 1.2)}
            >
              <Minus />
            </Button>
            <span className="w-10 text-center text-2xs text-muted-foreground tabular-nums">
              {Math.round(canvas.zoom * 100)}%
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Zoom in"
              onClick={() => canvas.zoomBy(1.2)}
            >
              <Plus />
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label="Fit the view" onClick={canvas.reset}>
              <Maximize2 />
            </Button>
          </div>
        </div>
        <div
          className="relative m-4 min-h-[480px] flex-1 cursor-grab overflow-hidden rounded-lg border border-border bg-background active:cursor-grabbing"
          style={{
            backgroundImage: "radial-gradient(var(--border) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }}
          data-testid="studio-nodes"
          {...canvas.handlers}
        >
          <div
            className="absolute top-0 left-0 origin-top-left"
            style={{
              width: STAGE.w,
              height: STAGE.h,
              transform: `translate(${canvas.pan.x}px, ${canvas.pan.y}px) scale(${canvas.zoom})`,
            }}
          >
            {stage}
          </div>
        </div>
      </div>
      {capability && (
        <CapabilityPanel
          key={capability.id}
          projectId={projectId}
          view={view}
          capability={capability}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
