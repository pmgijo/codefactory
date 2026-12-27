import type { StudioDomain, StudioStory } from "@codefactory/contracts";
import { C, KindTag, type Mark, markStyle, rad } from "./node-parts";

/** The node view's domains, story lanes, legend and mini map, in the Studio mockup's look. */

/** A domain on the product view: a ring with how much is built, its capabilities as dots around it. */
export function DomainRing({
  domain,
  x,
  y,
  fill,
  pct,
  dots,
  onOpen,
}: {
  domain: StudioDomain;
  x: number;
  y: number;
  fill: string;
  pct: number;
  dots: { mark: Mark; on: boolean }[];
  onOpen: () => void;
}) {
  const dot = { done: "#a4a8b0", partial: "#62666d" } as Record<string, string>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${domain.name}, ${pct} percent built`}
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: "translate(-50%, -46px)",
        width: 150,
        padding: 0,
        border: 0,
        background: "transparent",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <span
        style={{
          position: "relative",
          width: 92,
          height: 92,
          borderRadius: "50%",
          background: fill,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 14px 34px rgba(0,0,0,0.5)",
        }}
      >
        <span
          style={{
            width: 76,
            height: 76,
            borderRadius: "50%",
            background: C.card,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 15,
            fontWeight: 700,
            color: C.text,
          }}
        >
          {pct}%
        </span>
        {dots.map((d, j) => {
          const a = rad(-90 + (j / dots.length) * 360);
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: dots follow the capabilities' order.
              key={j}
              aria-hidden="true"
              style={{
                position: "absolute",
                left: 46 + 68 * Math.cos(a) - 4,
                top: 46 + 68 * Math.sin(a) - 4,
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: dot[d.mark] ?? "#34363a",
                opacity: d.on ? 1 : 0.18,
              }}
            />
          );
        })}
      </span>
      <span
        style={{
          marginTop: 26,
          fontSize: 13,
          fontWeight: 600,
          color: C.text,
          whiteSpace: "nowrap",
          background: "rgba(15,17,21,0.85)",
          padding: "2px 8px",
          borderRadius: 4,
        }}
      >
        {domain.name}
      </span>
      <span style={{ fontSize: 11, color: C.muted }}>
        Domain · {domain.capabilities.length} capabilities
      </span>
    </button>
  );
}

/** Another domain, small, down the side while one is open. */
export function SmallDomain({
  domain,
  x,
  y,
  fill,
  pct,
  onOpen,
}: {
  domain: StudioDomain;
  x: number;
  y: number;
  fill: string;
  pct: number;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${domain.name}, ${pct} percent built`}
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: "translate(-50%, -20px)",
        width: 92,
        padding: 0,
        border: 0,
        background: "transparent",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <span
        style={{
          width: 40,
          height: 40,
          borderRadius: "50%",
          background: fill,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 6px 16px rgba(0,0,0,0.45)",
        }}
      >
        <span
          style={{
            width: 24,
            height: 24,
            borderRadius: "50%",
            background: C.card,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 10,
            fontWeight: 700,
            color: C.soft,
          }}
        >
          {pct}
        </span>
      </span>
      <span
        style={{
          marginTop: 4,
          fontSize: 10.5,
          color: C.muted,
          whiteSpace: "nowrap",
          maxWidth: 92,
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {domain.name}
      </span>
    </button>
  );
}

/** One column of an epic's stories, for one stage. */
export function Lane({
  x,
  label,
  mark,
  stories,
  stageOf,
  onOpen,
}: {
  x: number;
  label: string;
  mark: Mark;
  stories: StudioStory[];
  stageOf: (s: StudioStory) => Mark;
  onOpen: () => void;
}) {
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: 50,
        width: 140,
        padding: 8,
        boxSizing: "border-box",
        borderRadius: 6,
        background: "rgba(20,22,27,0.92)",
        border: `1px solid ${C.line}`,
      }}
    >
      <div style={{ padding: "0 2px 6px" }}>
        <KindTag kind="Story" />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "0 2px 8px" }}>
        <span style={markStyle(mark)} />
        <span style={{ fontSize: 12.5, fontWeight: 700 }}>{label}</span>
        <span style={{ marginLeft: "auto", fontSize: 11.5, color: C.muted }}>{stories.length}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        {stories.slice(0, 8).map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={onOpen}
            title={s.title}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              width: "100%",
              minHeight: 28,
              padding: "6px 8px",
              boxSizing: "border-box",
              borderRadius: 5,
              textAlign: "left",
              background: C.card,
              border: `1px solid ${C.line}`,
              color: C.text,
            }}
          >
            <span style={markStyle(stageOf(s))} />
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                lineHeight: 1.25,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {s.title}
            </span>
          </button>
        ))}
        {stories.length > 8 && (
          <span style={{ fontSize: 12, color: C.soft, textAlign: "center" }}>
            +{stories.length - 8} more in the list
          </span>
        )}
      </div>
    </div>
  );
}

export function Legend() {
  const item = (mark: Mark, label: string) => (
    <span key={label} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={markStyle(mark)} />
      {label}
    </span>
  );
  return (
    <div
      style={{
        position: "absolute",
        left: 16,
        bottom: 14,
        display: "flex",
        flexWrap: "wrap",
        gap: 10,
        fontSize: 12,
        color: C.muted,
      }}
    >
      {item("done", "Done")}
      {item("partial", "Partial")}
      {item("missing", "Not started")}
      {item("proposed", "Needs your yes")}
    </div>
  );
}

/** Every domain as a dot, coloured by how much is built; the open one ringed. */
export function MiniMap({
  domains,
  current,
  pct,
}: {
  domains: StudioDomain[];
  current: string | null;
  pct: (d: StudioDomain) => number;
}) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: "relative",
        width: 132,
        height: 86,
        borderRadius: 6,
        background: "rgba(20,22,27,0.92)",
        border: `1px solid ${C.line}`,
      }}
    >
      {domains.map((d, i) => {
        const a = rad(-90 + (i * 360) / Math.max(1, domains.length));
        const x = 66 + 46 * Math.cos(a);
        const y = 43 + 28 * Math.sin(a);
        const p = pct(d);
        const on = d.id === current;
        const size = on ? 12 : 8;
        return (
          <span
            key={d.id}
            style={{
              position: "absolute",
              left: x - size / 2,
              top: y - size / 2,
              width: size,
              height: size,
              borderRadius: "50%",
              background: p >= 75 ? C.done : p >= 40 ? C.partial : "#62666d",
              boxShadow: on ? `0 0 0 3px ${C.text}` : "none",
            }}
          />
        );
      })}
    </div>
  );
}
