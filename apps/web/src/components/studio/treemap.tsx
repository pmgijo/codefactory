import { Maximize2, Minimize2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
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
/** The least area a tile gets, in px²: smaller ones fold into one "N more" tile for the group. */
const MIN_TILE = 26 * 26;

type Cell<T> = { kind: "item"; item: T; v: number } | { kind: "more"; n: number; v: number };

/**
 * A group's tiles, largest first, with the ones too small to point at folded into one "N more"
 * tile. A large old app has thousands of features: drawing each as a sliver freezes the page and
 * shows nothing anyone can read.
 */
export function foldTiles<T>(items: T[], value: (t: T) => number, area: number): Cell<T>[] {
  const cells = items
    .map((item) => ({ kind: "item" as const, item, v: Math.max(1, value(item)) }))
    .sort((a, b) => b.v - a.v);
  const fit = Math.max(1, Math.floor(area / MIN_TILE));
  if (cells.length <= fit) return cells;
  const kept = cells.slice(0, fit - 1);
  const rest = cells.slice(fit - 1);
  return [...kept, { kind: "more", n: rest.length, v: rest.reduce((n, c) => n + c.v, 0) }];
}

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
  tileSub,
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
  /** A second, smaller line on a tile big enough for it, such as its counts. */
  tileSub?: (item: T) => string;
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
  // Full screen, for a big screen or a projector: Esc or Close goes back.
  const [max, setMax] = useState(false);
  const [screenH, setScreenH] = useState(() =>
    typeof window === "undefined" ? 800 : window.innerHeight,
  );
  useEffect(() => {
    if (!max) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMax(false);
    const size = () => setScreenH(window.innerHeight);
    size();
    window.addEventListener("keydown", key);
    window.addEventListener("resize", size);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", size);
    };
  }, [max]);
  // The callers' functions change every render; the latest are read through a ref so that the
  // layout and the tiles are worked out again only when the data or the width changes, never on
  // hover or a poll that brought nothing new.
  const fns = useRef({ value, tileKey, tileLabel, tileSub, tileClass, onTile, onGroup });
  // Opening a tile or a group leaves full screen, so what opens isn't hidden behind it.
  fns.current = {
    value,
    tileKey,
    tileLabel,
    tileSub,
    tileClass,
    onTile:
      onTile &&
      ((item: T) => {
        setMax(false);
        onTile(item);
      }),
    onGroup:
      onGroup &&
      ((key: string) => {
        setMax(false);
        onGroup(key);
      }),
  };
  const look = groups.map((g) => g.items.map((t) => tileClass?.(t) ?? "").join("|")).join("/");
  // `look` stands for the tiles' colours, which come from the caller's function.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the colours change the tiles
  const tiles = useMemo(() => {
    const f = fns.current;
    const count = groups.reduce((n, g) => n + g.items.length, 0);
    const height = max ? Math.max(320, screenH - 110) : heightFor(count);
    const weight = (g: TreeGroup<T>) => g.items.reduce((n, t) => n + Math.max(1, f.value(t)), 0);
    // Before it is measured (and in tests), lay it out at a usual width.
    const boxes = squarify(groups, weight, { x: 0, y: 0, w: width || 960, h: height });
    const drawn = boxes.map((b) => {
      const g = b.item;
      const head = b.h > 44 && b.w > 70;
      const top = head ? HEAD + (g.bar !== undefined ? 3 : 0) : GAP;
      const inner = { x: GAP, y: top, w: b.w - GAP * 2, h: b.h - top - GAP };
      const cells = squarify(
        foldTiles(g.items, f.value, Math.max(0, inner.w * inner.h)),
        (c) => c.v,
        inner,
      );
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
                disabled={!f.onGroup}
                onClick={() => fns.current.onGroup?.(g.key)}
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
            const box = {
              left: c.x + 1,
              top: c.y + 1,
              width: Math.max(0, c.w - 2),
              height: Math.max(0, c.h - 2),
            };
            const big = c.w > 58 && c.h > 24;
            const cell = c.item;
            if (cell.kind === "more") {
              const name = `${cell.n.toLocaleString()} more in ${g.label}`;
              return (
                <button
                  key="more"
                  type="button"
                  title={name}
                  aria-label={name}
                  disabled={!f.onGroup}
                  onClick={() => fns.current.onGroup?.(g.key)}
                  className="absolute flex items-center justify-center overflow-hidden rounded-[3px] border border-dashed border-border text-2xs text-muted-foreground tabular-nums enabled:hover:text-foreground"
                  style={box}
                  data-testid="treemap-more"
                >
                  {big ? `${cell.n.toLocaleString()} more` : `+${cell.n}`}
                </button>
              );
            }
            const t = cell.item;
            const name = f.tileLabel(t);
            return (
              <button
                key={f.tileKey(t)}
                type="button"
                aria-label={name}
                title={name}
                onMouseEnter={() => setHover(t)}
                onFocus={() => setHover(t)}
                onClick={() => fns.current.onTile?.(t)}
                className={cn(
                  "absolute overflow-hidden rounded-[3px] p-1 text-left text-2xs leading-tight outline-none transition-[filter] hover:brightness-125 focus-visible:ring-2 focus-visible:ring-primary",
                  f.tileClass?.(t) ?? "bg-muted text-foreground/80",
                )}
                style={box}
                data-testid="treemap-tile"
              >
                {big && <span className="line-clamp-3 break-words">{name}</span>}
                {big && c.h > 44 && f.tileSub && (
                  <span className="mt-0.5 block truncate text-[10px] opacity-75 tabular-nums">
                    {f.tileSub(t)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      );
    });
    return { height, drawn };
  }, [groups, width, look, max, screenH]);
  return (
    <div
      className={cn(
        "space-y-2",
        max && "fixed inset-0 z-50 flex flex-col space-y-2 bg-background px-6 py-4",
      )}
      data-testid={testId}
    >
      <div className={cn("flex items-center gap-2", !max && "justify-end -mb-1")}>
        {max && <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{label}</h2>}
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground"
          title={max ? "Back to the page (Esc)" : "Show the map on the whole screen"}
          onClick={() => setMax(!max)}
        >
          {max ? <Minimize2 /> : <Maximize2 />}
          {max ? "Close" : "Full screen"}
        </Button>
      </div>
      <section
        ref={ref}
        aria-label={label}
        className="relative w-full overflow-hidden rounded-lg border border-border bg-muted/30"
        style={{ height: tiles.height }}
        onMouseLeave={() => setHover(null)}
      >
        {tiles.drawn}
      </section>
      <div className="min-h-5 px-0.5 text-2xs text-muted-foreground">
        {hover ? info(hover) : hint}
      </div>
    </div>
  );
}
