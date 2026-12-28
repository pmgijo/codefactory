import type { StudioCapability } from "@codefactory/contracts";
import { History } from "lucide-react";
import { C, cardStyle, Impact, type Mark, StatusMark } from "./node-parts";

/** The node view's cards for a capability and an epic, in the Studio mockup's look. */

const IMPACT_LEVEL = { high: 3, medium: 2, low: 1 } as const;
const IMPACT_LABEL = { high: "High impact", medium: "Medium impact", low: "Low impact" } as const;

export function CapabilityCard({
  capability,
  x,
  y,
  selected,
  mark,
  faded,
  legacy,
  epicMarks,
  onClick,
}: {
  capability: StudioCapability;
  x: number;
  y: number;
  selected: boolean;
  mark: Mark;
  /** Outside the "Show" filter: drawn faint. */
  faded: boolean;
  /** Legacy features map to it. */
  legacy: boolean;
  /** Its first epics' marks, one bar each. */
  epicMarks: Mark[];
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      data-look={mark}
      onClick={onClick}
      style={cardStyle({ x, y, width: 218, selected, opacity: faded ? 0.28 : 1 })}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 7, width: "100%" }}>
        <StatusMark mark={mark} />
        <span style={{ flex: 1, fontSize: 13, fontWeight: 600, lineHeight: 1.2 }}>
          {capability.name}
        </span>
        {legacy && (
          <span
            title="Legacy features map to it"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 2,
              fontSize: 10,
              color: C.muted,
              border: `1px solid ${C.edge}`,
              borderRadius: 3,
              padding: "0 4px",
            }}
          >
            <History size={10} /> Legacy
          </span>
        )}
      </span>
      <span
        style={{
          display: "flex",
          alignItems: "center",
          gap: 3,
          width: "100%",
          paddingLeft: 12,
          boxSizing: "border-box",
        }}
      >
        {epicMarks.length > 1 &&
          epicMarks.map((m, i) => {
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: one bar per epic, in order.
                key={i}
                style={{
                  width: 12,
                  height: 4,
                  borderRadius: 2,
                  background:
                    m === "done" ? C.muted : m === "partial" ? "var(--st-mid)" : C.ringBack,
                }}
              />
            );
          })}
        <span style={{ marginLeft: "auto", fontSize: 11, color: C.muted }}>
          {capability.epics.length > 0
            ? `${capability.epics.length} ${capability.epics.length === 1 ? "epic" : "epics"}`
            : mark === "done"
              ? "Built"
              : "No epics yet"}
        </span>
      </span>
      {mark !== "done" && capability.gap && (
        <span style={{ paddingLeft: 12 }}>
          <Impact
            level={IMPACT_LEVEL[capability.gap.impact]}
            label={IMPACT_LABEL[capability.gap.impact]}
          />
        </span>
      )}
    </button>
  );
}

export function EpicCard({
  title,
  x,
  y,
  selected,
  proposed,
  mark,
  bars,
  count,
  onClick,
}: {
  title: string;
  x: number;
  y: number;
  selected: boolean;
  /** It has stories waiting on the person's yes: dashed violet, with a note. */
  proposed: boolean;
  mark: Mark;
  /** Its stories by stage, as [count, colour] segments of one bar. */
  bars: [number, string][];
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      style={cardStyle({ x, y, width: 250, selected, proposed })}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 7, width: "100%" }}>
        <StatusMark mark={proposed ? "proposed" : mark} />
        <span style={{ flex: 1, fontSize: 13, fontWeight: 600, lineHeight: 1.2 }}>{title}</span>
      </span>
      <span
        style={{
          display: "flex",
          alignItems: "center",
          gap: 3,
          width: "100%",
          paddingLeft: 12,
          boxSizing: "border-box",
        }}
      >
        <span
          style={{
            display: "flex",
            flex: 1,
            maxWidth: 120,
            height: 6,
            borderRadius: 3,
            overflow: "hidden",
            gap: 2,
            background: "var(--st-bar)",
          }}
        >
          {bars
            .filter(([count]) => count > 0)
            .map(([count, color]) => (
              <span key={color} style={{ flex: count, height: "100%", background: color }} />
            ))}
        </span>
        <span style={{ marginLeft: "auto", fontSize: 11, color: C.muted }}>{count} stories</span>
      </span>
      {proposed && (
        <span style={{ fontSize: 11, paddingLeft: 12, color: "var(--st-yes-text)" }}>
          Proposed · needs your yes
        </span>
      )}
    </button>
  );
}
