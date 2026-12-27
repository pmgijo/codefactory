import type { CSSProperties } from "react";

/**
 * The node view's look, as the approved Studio mockup draws it: a stage with a dot grid, rings
 * that fill as things are built, round status marks and thin edges. Its colours are the
 * `--st-*` variables in `index.css`, so it follows the app's light or dark theme.
 */

/** The stage the nodes are laid out on, in px; it is scaled to fit the box and centred. */
export const STAGE = { w: 1000, h: 640 };
export const rad = (deg: number) => (deg * Math.PI) / 180;

export const C = {
  stage: "var(--st-stage)",
  card: "var(--st-card)",
  cardOn: "var(--st-card-on)",
  core: "var(--st-core)",
  line: "var(--st-line)",
  edge: "var(--st-edge)",
  text: "var(--st-text)",
  soft: "var(--st-soft)",
  muted: "var(--st-muted)",
  faint: "var(--st-faint)",
  done: "var(--st-done)",
  partial: "var(--st-partial)",
  missing: "var(--st-missing)",
  factory: "var(--st-factory)",
  yes: "var(--st-yes)",
  ring: "var(--st-ring)",
  ringBack: "var(--st-ring-back)",
};

/** done, partial, missing for capabilities and epics; the story stages for stories. */
export type Mark =
  | "done"
  | "partial"
  | "missing"
  | "proposed"
  | "approved"
  | "infactory"
  | "propen"
  | "merged"
  | "rejected";

const ICON: CSSProperties = {
  display: "inline-block",
  width: 12,
  height: 12,
  borderRadius: "50%",
  boxSizing: "border-box",
  flexShrink: 0,
};

/** The round status mark: filled when done, a part filled for how far along, dashed when not started. */
export function markStyle(mark: Mark): CSSProperties {
  const fill = (c: string, pct: number): CSSProperties => ({
    border: `1.5px solid ${c}`,
    background: `conic-gradient(${c} 0 ${pct}%, transparent ${pct}% 100%)`,
  });
  switch (mark) {
    case "done":
    case "merged":
      return {
        ...ICON,
        background: C.done,
        border: `1.5px solid ${C.done}`,
        boxShadow: "inset 0 0 0 2px var(--st-stage)",
      };
    case "partial":
      return { ...ICON, ...fill(C.partial, 50) };
    case "propen":
      return { ...ICON, ...fill(C.partial, 75) };
    case "infactory":
      return { ...ICON, ...fill(C.factory, 50) };
    case "approved":
      return { ...ICON, ...fill(C.yes, 25) };
    case "proposed":
      return { ...ICON, border: `1.5px dotted ${C.yes}` };
    case "rejected":
      return {
        ...ICON,
        background: "var(--st-rejected)",
        border: "1.5px solid var(--st-rejected)",
      };
    default:
      return { ...ICON, border: `1.5px dashed ${C.missing}` };
  }
}

export function StatusMark({ mark }: { mark: Mark }) {
  return <span aria-hidden="true" style={markStyle(mark)} />;
}

/** A ring filled light grey for how much is built (partly built counts half). */
export function ring(done: number, partial: number, total: number): string {
  const a = ((done + partial / 2) / Math.max(1, total)) * 100;
  return `conic-gradient(${C.ring} 0 ${a}%, ${C.ringBack} ${a}% 100%)`;
}

export const pctOf = (done: number, partial: number, total: number) =>
  Math.round(((done + partial / 2) / Math.max(1, total)) * 100);

/** A thin line between two points of the stage. */
export function Edge({
  from,
  to,
  color = C.ringBack,
  width = 1.5,
  dashed,
  opacity = 1,
}: {
  from: [number, number];
  to: [number, number];
  color?: string;
  width?: number;
  dashed?: boolean;
  opacity?: number;
}) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  return (
    <span
      aria-hidden="true"
      style={{
        position: "absolute",
        left: from[0],
        top: from[1],
        width: Math.hypot(dx, dy),
        height: 0,
        borderTop: `${width}px ${dashed ? "dashed" : "solid"} ${color}`,
        transform: `rotate(${Math.atan2(dy, dx)}rad)`,
        transformOrigin: "0 0",
        pointerEvents: "none",
        opacity,
      }}
    />
  );
}

/** The gap's impact as three bars, brightest for high. */
export function Impact({ level, label }: { level: number; label: string }) {
  return (
    <span style={{ display: "flex", alignItems: "flex-end", gap: 2 }}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          style={{
            display: "inline-block",
            width: 3,
            height: 3 + i * 3,
            borderRadius: 1,
            background: i <= level ? (level === 3 ? C.text : C.muted) : C.edge,
          }}
        />
      ))}
      <span
        style={{
          marginLeft: 5,
          lineHeight: 1,
          fontSize: 11,
          color: level === 3 ? C.soft : C.faint,
        }}
      >
        {label}
      </span>
    </span>
  );
}

/** A big ring with a number in it, for the domain, capability or epic in focus. */
export function FocusRing({
  x,
  y,
  fill,
  value,
  unit,
  name,
  sub,
  kind,
  size = 132,
}: {
  /** What it is, shown above its name. */
  kind: Kind;
  x: number;
  y: number;
  fill: string;
  value: string;
  unit: string;
  name: string;
  sub: string;
  size?: number;
}) {
  // A thin ring, a hairline heavier than the cards' borders, so it reads as progress.
  const core = size - 6;
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: `translate(-50%, -${size / 2}px)`,
        width: 220,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <div
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          background: fill,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 18px 44px var(--st-shadow)",
        }}
      >
        <div
          style={{
            width: core,
            height: core,
            borderRadius: "50%",
            background: C.core,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 2,
          }}
        >
          <span
            style={{
              fontSize: size > 120 ? 20 : 18,
              fontWeight: 700,
              lineHeight: 1,
              color: C.text,
            }}
          >
            {value}
          </span>
          <span style={{ fontSize: 11, color: C.muted }}>{unit}</span>
        </div>
      </div>
      <div style={{ marginTop: 10 }}>
        <KindTag kind={kind} />
      </div>
      <div
        style={{
          marginTop: 4,
          fontSize: 14,
          fontWeight: 700,
          textAlign: "center",
          lineHeight: 1.2,
          color: C.text,
        }}
      >
        {name}
      </div>
      <div style={{ fontSize: 12, color: C.muted, textAlign: "center" }}>{sub}</div>
    </div>
  );
}

/** A card node: the look of capabilities and epics on the stage. */
export function cardStyle(opts: {
  x: number;
  y: number;
  width: number;
  selected: boolean;
  proposed?: boolean;
  opacity?: number;
}): CSSProperties {
  return {
    position: "absolute",
    left: opts.x,
    top: opts.y,
    transform: "translate(-50%, -50%)",
    width: opts.width,
    minHeight: 46,
    padding: "10px 12px",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    gap: 8,
    borderRadius: 8,
    textAlign: "left",
    color: C.text,
    opacity: opts.opacity ?? 1,
    background: opts.selected ? C.cardOn : C.card,
    border: opts.selected
      ? `1px solid ${C.partial}`
      : opts.proposed
        ? "1.5px dashed rgba(167,139,250,0.8)"
        : `1px solid ${C.line}`,
    boxShadow: opts.selected
      ? "0 0 0 5px var(--st-glow), 0 20px 40px var(--st-shadow)"
      : "0 10px 24px var(--st-shadow)",
  };
}

/** What a node is: Domain, Capability, Epic or Story, as a small caption. */
export type Kind = "Product" | "Domain" | "Capability" | "Epic" | "Story";

export function KindTag({ kind, color = C.faint }: { kind: Kind; color?: string }) {
  return (
    <span
      data-kind={kind}
      style={{
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        lineHeight: 1,
        color,
      }}
    >
      {kind}
    </span>
  );
}
