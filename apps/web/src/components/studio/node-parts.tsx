import type { StudioCapability, StudioDomain, StudioView } from "@codefactory/contracts";
import { History } from "lucide-react";
import { type CapabilityLook, capabilitySummary } from "@/lib/studio-backlog";
import { cn } from "@/lib/utils";
import { ImpactBars, LOOK_LABEL, LookMark } from "./capability-panel";

/** The stage the nodes are laid out on, in px; the view zooms and pans over it. */
export const STAGE = { w: 1000, h: 640 };
export const CENTER = { x: 500, y: 320 };
export const rad = (deg: number) => (deg * Math.PI) / 180;

type Look = CapabilityLook;

/** How much of a domain is built: built counts whole, partly built half. */
export function builtShare(looks: Look[]) {
  const n = looks.length || 1;
  const built = looks.filter((l) => l === "built").length / n;
  const partial = looks.filter((l) => l === "partial").length / n;
  return { built, partial, pct: Math.round((built + partial / 2) * 100) };
}

/** A ring filled green for built, grey for partly built, the rest empty. */
export function ringFill(looks: Look[]): string {
  const { built, partial } = builtShare(looks);
  const a = built * 100;
  const b = a + partial * 100;
  return `conic-gradient(var(--status-done) 0 ${a}%, var(--muted-foreground) ${a}% ${b}%, var(--border) ${b}% 100%)`;
}

const LOOK_DOT: Record<Look, string> = {
  built: "bg-status-done",
  partial: "bg-muted-foreground",
  missing: "bg-border",
};

/** A domain as a ring showing how much is built, its capabilities as dots around it. */
export function DomainNode({
  domain,
  looks,
  x,
  y,
  small,
  onOpen,
}: {
  domain: StudioDomain;
  looks: Look[];
  x: number;
  y: number;
  small?: boolean;
  onOpen: () => void;
}) {
  const { pct } = builtShare(looks);
  const size = small ? 40 : 92;
  const core = small ? 26 : 76;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${domain.name}, ${pct} percent built`}
      className="absolute flex flex-col items-center"
      style={{
        left: x,
        top: y,
        width: small ? 96 : 160,
        transform: `translate(-50%, -${size / 2}px)`,
      }}
    >
      <span
        className="relative flex items-center justify-center rounded-full shadow-lg"
        style={{ width: size, height: size, background: ringFill(looks) }}
      >
        <span
          className={cn(
            "flex items-center justify-center rounded-full bg-card font-semibold",
            small ? "text-3xs text-muted-foreground" : "text-[15px]",
          )}
          style={{ width: core, height: core }}
        >
          {pct}%
        </span>
        {!small &&
          looks.map((look, i) => {
            const a = rad(-90 + (i / looks.length) * 360);
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: dots follow the capabilities' order.
                key={i}
                aria-hidden="true"
                className={cn("absolute size-2 rounded-full", LOOK_DOT[look])}
                style={{
                  left: size / 2 + 66 * Math.cos(a) - 4,
                  top: size / 2 + 66 * Math.sin(a) - 4,
                }}
              />
            );
          })}
      </span>
      <span
        className={cn(
          "max-w-full truncate rounded px-2 py-0.5",
          small
            ? "mt-1 text-3xs text-muted-foreground"
            : "mt-7 bg-background/85 text-[13px] font-medium",
        )}
      >
        {domain.name}
      </span>
      {!small && (
        <span className="text-2xs text-muted-foreground">
          {domain.capabilities.length} capabilities
        </span>
      )}
    </button>
  );
}

/** A capability as a card: its state, its epics as bars, the gap's impact, a legacy badge. */
export function CapabilityNode({
  capability,
  view,
  legacy,
  x,
  y,
  selected,
  onSelect,
}: {
  capability: StudioCapability;
  view: StudioView;
  legacy: { features: number; gaps: number } | undefined;
  x: number;
  y: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const sum = capabilitySummary(capability, view.progress);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-look={sum.look}
      className={cn(
        "absolute flex w-[218px] flex-col gap-2 rounded-lg border bg-card px-3 py-2.5 text-left shadow-lg transition-colors hover:bg-accent",
        selected ? "border-primary ring-1 ring-primary" : "border-border",
      )}
      style={{ left: x, top: y, transform: "translate(-50%, -50%)" }}
    >
      <span className="flex w-full items-center gap-2">
        <LookMark look={sum.look} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{capability.name}</span>
        {legacy && (
          <span
            className="flex items-center gap-0.5 rounded-sm border border-border px-1 text-3xs text-muted-foreground"
            title={`${legacy.features} legacy features, ${legacy.gaps} not yet carried over or retired`}
          >
            <History className="size-2.5" /> Legacy
          </span>
        )}
      </span>
      <span className="flex w-full items-center gap-[3px] pl-4.5">
        {capability.epics.slice(0, 8).map((e) => {
          const s = capabilitySummary({ ...capability, epics: [e] }, view.progress);
          return (
            <span
              key={e.id}
              className={cn("h-1 w-3 rounded-sm", LOOK_DOT[s.look])}
              title={e.title}
            />
          );
        })}
        <span className="ml-auto text-3xs text-muted-foreground">
          {capability.epics.length} epics
        </span>
      </span>
      <span className="flex w-full items-center gap-2 pl-4.5 text-3xs text-muted-foreground">
        <span>{LOOK_LABEL[sum.look]}</span>
        {sum.toDecide > 0 && <span className="text-violet-400">{sum.toDecide} to decide</span>}
        <span className="ml-auto">
          <ImpactBars gap={sum.look === "built" ? null : capability.gap} />
        </span>
      </span>
    </button>
  );
}

/** A straight line between two points on the stage. */
export function Edge({
  from,
  to,
  dashed,
}: {
  from: [number, number];
  to: [number, number];
  dashed?: boolean;
}) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  return (
    <span
      aria-hidden="true"
      className={cn("absolute origin-left border-t border-border", dashed && "border-dashed")}
      style={{
        left: from[0],
        top: from[1],
        width: Math.hypot(dx, dy),
        transform: `rotate(${Math.atan2(dy, dx)}rad)`,
      }}
    />
  );
}
