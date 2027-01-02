import type { CSSProperties } from "react";

/**
 * The heatmap's marks: round status marks and impact bars. Their colours are the `--st-*`
 * variables in `index.css`, so they follow the app's light or dark theme.
 */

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
