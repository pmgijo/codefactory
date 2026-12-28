import type { StudioDomain, StudioStory } from "@codefactory/contracts";
import { C, type Mark, markStyle, rad } from "./node-parts";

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
  const dot = { done: "var(--st-dot-done)", partial: C.partial } as Record<string, string>;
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
          boxShadow: "0 14px 34px var(--st-shadow)",
        }}
      >
        <span
          style={{
            width: 86,
            height: 86,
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
                left: 46 + 60 * Math.cos(a) - 4,
                top: 46 + 60 * Math.sin(a) - 4,
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: dot[d.mark] ?? "var(--st-rejected)",
                opacity: d.on ? 1 : 0.18,
              }}
            />
          );
        })}
      </span>
      <span
        style={{
          marginTop: 26,
          fontSize: 14,
          fontWeight: 600,
          color: C.text,
          whiteSpace: "nowrap",
          background: "var(--st-chip)",
          padding: "2px 8px",
          borderRadius: 4,
        }}
      >
        {domain.name}
      </span>
      <span style={{ fontSize: 12, color: C.muted }}>
        {domain.capabilities.length}{" "}
        {domain.capabilities.length === 1 ? "capability" : "capabilities"}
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
          boxShadow: "0 6px 16px var(--st-shadow)",
        }}
      >
        <span
          style={{
            width: 34,
            height: 34,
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
  width = 140,
  label,
  mark,
  stories,
  stageOf,
  onOpen,
}: {
  x: number;
  width?: number;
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
        width,
        padding: 8,
        boxSizing: "border-box",
        borderRadius: 6,
        background: "var(--st-overlay)",
        border: `1px solid ${C.line}`,
      }}
    >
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
  const item = (mark: Mark, label: string, hint: string) => (
    <span key={label} title={hint} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={markStyle(mark)} />
      {label}
    </span>
  );
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 10,
        fontSize: 11,
        color: "var(--muted-foreground)",
      }}
    >
      {item("done", "Built", "Works end to end")}
      {item("partial", "Partly built", "Some of it exists, with a gap")}
      {item("missing", "Not started", "Nothing of it exists yet")}
      {item("proposed", "Needs your yes", "Proposed stories waiting for your accept")}
    </div>
  );
}

/**
 * What needs the person, as two buttons that filter the view: stories waiting on their yes and
 * high-impact gaps. Shows "Nothing waits on you" when both are zero.
 */
export function NeedsYou({
  toDecide,
  highGaps,
  onDecide,
  onGaps,
}: {
  toDecide: number;
  highGaps: number;
  onDecide?: () => void;
  onGaps?: () => void;
}) {
  if (toDecide === 0 && highGaps === 0) {
    return <span className="text-xs text-muted-foreground">Nothing waits on you</span>;
  }
  const chip =
    "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-2xs transition-colors hover:bg-accent";
  return (
    <span className="flex flex-wrap items-center gap-1.5" data-testid="studio-needs-you">
      {toDecide > 0 && (
        <button
          type="button"
          onClick={onDecide}
          className={chip}
          style={{ borderColor: "rgba(167,139,250,0.45)", color: "var(--st-yes-text)" }}
        >
          <span className="size-1.5 rounded-full" style={{ background: C.yes }} />
          {toDecide} {toDecide === 1 ? "story waits" : "stories wait"} on your yes
        </button>
      )}
      {highGaps > 0 && (
        <button type="button" onClick={onGaps} className={`${chip} border-input text-foreground`}>
          {highGaps} high impact {highGaps === 1 ? "gap" : "gaps"}
        </button>
      )}
    </span>
  );
}
