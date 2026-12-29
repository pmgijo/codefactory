import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { squarify } from "./treemap-layout";

/**
 * A two-level treemap: boxes for groups (a module, an area) sized by what is in them, and inside
 * each a tile per item sized by its own weight. Pointing at a tile shows its line under the map;
 * a click opens it. A group's name opens the group. Colour comes from the caller, so the same map
 * serves the neutral app maps and the coloured parity map.
 */

export interface TreeGroup<T> {
  key: string;
  label: string;
  /** A short line beside the name, such as "12 · 40% built". */
  meta?: string;
  items: T[];
  /** A thin bar under the name, as a share from 0 to 1 (how much is built). */
  bar?: number;
}

const HEAD = 22;
const GAP = 2;

/** The map's height for how many tiles it holds: enough to point at each, never a wall. */
const heightFor = (tiles: number) =>
  Math.round(Math.min(680, Math.max(320, Math.sqrt(tiles) * 46)));

function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function Treemap<T>({
  groups,
  value,
  tileKey,
  tileLabel,
  tileClass,
  info,
  hint,
  onTile,
  onGroup,
  label,
  testId,
}: {
  groups: TreeGroup<T>[];
  value: (item: T) => number;
  tileKey: (item: T) => string;
  tileLabel: (item: T) => string;
  tileClass?: (item: T) => string;
  /** The line under the map for the tile pointed at. */
  info: (item: T) => ReactNode;
  /** What the line says while nothing is pointed at. */
  hint: ReactNode;
  onTile?: (item: T) => void;
  onGroup?: (key: string) => void;
  label: string;
  testId?: string;
}) {
  const [ref, width] = useWidth<HTMLElement>();
  const [hover, setHover] = useState<T | null>(null);
  const weight = (g: TreeGroup<T>) => g.items.reduce((n, t) => n + Math.max(1, value(t)), 0);
  const tiles = groups.reduce((n, g) => n + g.items.length, 0);
  const height = heightFor(tiles);
  // Before it is measured (and in tests), lay it out at a usual width.
  const boxes = squarify(groups, weight, { x: 0, y: 0, w: width || 960, h: height });
  return (
    <div className="space-y-2" data-testid={testId}>
      <section
        ref={ref}
        aria-label={label}
        className="relative w-full overflow-hidden rounded-lg border border-border bg-muted/30"
        style={{ height }}
        onMouseLeave={() => setHover(null)}
      >
        {boxes.map((b) => {
          const g = b.item;
          const head = b.h > 44 && b.w > 70;
          const inner = {
            x: GAP,
            y: head ? HEAD + (g.bar !== undefined ? 3 : 0) : GAP,
            w: b.w - GAP * 2,
            h: b.h - (head ? HEAD + (g.bar !== undefined ? 3 : 0) : GAP) - GAP,
          };
          const cells = squarify(g.items, (t) => Math.max(1, value(t)), inner);
          return (
            <div
              key={g.key}
              className="absolute border border-border/70 bg-card/60"
              style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
              data-testid="treemap-group"
            >
              {head && (
                <>
                  <button
                    type="button"
                    disabled={!onGroup}
                    onClick={() => onGroup?.(g.key)}
                    className="flex h-[22px] w-full min-w-0 items-center gap-1.5 px-1.5 text-left text-2xs enabled:hover:text-foreground"
                    title={`${g.label}${g.meta ? ` · ${g.meta}` : ""}`}
                  >
                    <span className="truncate font-medium text-foreground/90">{g.label}</span>
                    {g.meta && (
                      <span className="shrink-0 truncate text-muted-foreground tabular-nums">
                        {g.meta}
                      </span>
                    )}
                  </button>
                  {g.bar !== undefined && (
                    <div className="mx-1.5 h-[3px] overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-foreground/45"
                        style={{ width: `${Math.round(g.bar * 100)}%` }}
                      />
                    </div>
                  )}
                </>
              )}
              {cells.map((c) => {
                const t = c.item;
                const name = tileLabel(t);
                const big = c.w > 58 && c.h > 24;
                return (
                  <button
                    key={tileKey(t)}
                    type="button"
                    aria-label={name}
                    title={name}
                    onMouseEnter={() => setHover(t)}
                    onFocus={() => setHover(t)}
                    onClick={() => onTile?.(t)}
                    className={cn(
                      "absolute overflow-hidden rounded-[3px] p-1 text-left text-2xs leading-tight outline-none transition-[filter] hover:brightness-125 focus-visible:ring-2 focus-visible:ring-primary",
                      tileClass?.(t) ?? "bg-muted text-foreground/80",
                      hover === t && "brightness-125",
                    )}
                    style={{
                      left: c.x + 1,
                      top: c.y + 1,
                      width: Math.max(0, c.w - 2),
                      height: Math.max(0, c.h - 2),
                    }}
                    data-testid="treemap-tile"
                  >
                    {big && <span className="line-clamp-3 break-words">{name}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </section>
      <div className="min-h-5 px-0.5 text-2xs text-muted-foreground">
        {hover ? info(hover) : hint}
      </div>
    </div>
  );
}
