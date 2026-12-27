import type { StudioCapability, StudioEpic, StudioView } from "@codefactory/contracts";
import { Maximize2 } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { capabilitySummary, type StoryStage, storyStage } from "@/lib/studio-backlog";
import { isGap, legacyFeatures } from "@/lib/studio-legacy";
import { useCanvas } from "./backlog-map";
import { CapabilityPanel } from "./capability-panel";
import { CapabilityCard, EpicCard } from "./node-cards";
import {
  CAP_CARD,
  cardColumns,
  EPIC_CARD,
  laneLayout,
  PAD,
  type Point,
  productLayout,
  SIDE,
  sideColumn,
} from "./node-layout";
import { C, Edge, FocusRing, type Kind, KindTag, type Mark, pctOf, ring } from "./node-parts";
import { DomainRing, Lane, Legend, NeedsYou, SmallDomain } from "./node-widgets";
import { BreakDownButton } from "./synth-bits";

type Level =
  | { at: "product" }
  | { at: "domain"; domain: string }
  | { at: "capability"; domain: string; capability: string }
  | { at: "epic"; domain: string; capability: string; epic: string };

type Filter = "all" | "impact" | "partial" | "missing" | "decide";

const STAGE_MARK: Record<StoryStage, Mark> = {
  proposed: "proposed",
  accepted: "approved",
  in_factory: "infactory",
  pr_open: "propen",
  merged: "merged",
  rejected: "rejected",
  closed: "rejected",
};

/** The story lanes of an epic, left to right. */
const LANES: { label: string; stages: StoryStage[]; mark: Mark }[] = [
  { label: "To decide", stages: ["proposed"], mark: "missing" },
  { label: "Approved", stages: ["accepted"], mark: "approved" },
  { label: "In factory", stages: ["in_factory"], mark: "infactory" },
  { label: "PR open", stages: ["pr_open"], mark: "propen" },
  { label: "Merged", stages: ["merged"], mark: "merged" },
];

/** One line under the breadcrumb on what this level shows and what a click does. */
const HINT: Record<Level["at"], string> = {
  product: "Each ring is a domain, filled as far as it is built. Open one to see its capabilities.",
  domain:
    "Each card is a capability. Click once for its details beside the map, again to open its epics.",
  capability: "Each card is an epic. Click once to pick it, again to see its stories.",
  epic: "The epic's stories by stage, from waiting on your yes to merged. Click one to open it.",
};

/** The panel's size in pixels, following it as it resizes. */
function usePanelSize() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 860, h: 560 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  return { ref, size };
}

/**
 * The backlog as a graph of nodes, as the Studio mockup draws it: the product in the middle with
 * its domains around it, each a ring that fills as it is built. A domain opens its capabilities
 * on an arc, a capability its epics, an epic its stories in lanes from "To decide" to "Merged".
 * The breadcrumb goes back up; a capability's epics and stories also open beside the stage.
 */
export function BacklogNodes({ projectId, view }: { projectId: string; view: StudioView }) {
  const domains = view.doc.domains;
  const [level, setLevel] = useState<Level>({ at: "product" });
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const panel = usePanelSize();
  const canvas = useCanvas();
  const box = panel.size;
  // The stage's size: the panel's, or more where the nodes need it (the panel then scrolls).
  let stageW = box.w;
  let stageH = box.h;
  const progress = view.progress;

  const capMark = (c: StudioCapability): Mark => {
    const look = capabilitySummary(c, progress).look;
    return look === "built" ? "done" : look;
  };
  const stages = (e: StudioEpic) =>
    e.stories
      .map((s) => storyStage(s, progress[s.id]))
      .filter((s) => s !== "rejected" && s !== "closed");
  const epicMark = (e: StudioEpic): Mark => {
    const st = stages(e);
    const merged = st.filter((s) => s === "merged").length;
    if (st.length > 0 && merged === st.length) return "done";
    if (merged > 0 || st.some((s) => s === "in_factory" || s === "pr_open")) return "partial";
    return "missing";
  };
  const counts = (marks: Mark[]) => ({
    d: marks.filter((m) => m === "done").length,
    p: marks.filter((m) => m === "partial").length,
    n: marks.length,
  });
  const passes = (c: StudioCapability) => {
    const m = capMark(c);
    if (filter === "all") return true;
    if (filter === "impact") return m !== "done" && c.gap?.impact === "high";
    if (filter === "decide") return capabilitySummary(c, progress).toDecide > 0;
    return filter === m;
  };
  const legacy = new Map<string, number>();
  for (const { feature } of legacyFeatures(view)) {
    if (feature.capabilityId)
      legacy.set(
        feature.capabilityId,
        (legacy.get(feature.capabilityId) ?? 0) + (isGap(feature) ? 1 : 0) + 0.001,
      );
  }

  const domain =
    level.at === "product" ? null : (domains.find((d) => d.id === level.domain) ?? null);
  const capability =
    level.at === "capability" || level.at === "epic"
      ? (domain?.capabilities.find((c) => c.id === level.capability) ?? null)
      : null;
  const epic =
    level.at === "epic" ? (capability?.epics.find((e) => e.id === level.epic) ?? null) : null;
  const panelCap =
    capability ??
    (picked ? domains.flatMap((d) => d.capabilities).find((c) => c.id === picked) : undefined);

  const go = (next: Level) => {
    setLevel(next);
    setPicked(null);
    canvas.reset();
  };
  const all = domains.flatMap((d) => d.capabilities);
  const product = counts(all.map(capMark));
  // What the "needs you" counts cover: the whole product, or the open domain or capability.
  const scope = capability ? [capability] : domain ? domain.capabilities : all;

  let stage: ReactNode = null;
  if (!domain) {
    const lay = productLayout(box, domains.length);
    stageW = lay.w;
    stageH = lay.h;
    const { center, pos } = lay;
    stage = (
      <>
        {pos.map((p, i) => (
          <Edge key={domains[i]?.id} from={center} to={p} color={C.ringBack} />
        ))}
        <div
          style={{
            position: "absolute",
            left: center[0],
            top: center[1],
            transform: "translate(-50%, -50%)",
            width: 210,
            padding: "10px 12px",
            borderRadius: 8,
            background: C.card,
            border: "1px solid var(--st-edge)",
            boxShadow: "0 18px 50px var(--st-shadow)",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 11, color: C.muted }}>Product</div>
          <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2, color: C.text }}>
            {domains.length} domains, {all.length} capabilities
          </div>
          <div
            style={{
              marginTop: 10,
              height: 6,
              borderRadius: 3,
              background: "var(--st-bar)",
              overflow: "hidden",
              display: "flex",
            }}
          >
            <span
              style={{
                width: `${(product.d / Math.max(1, product.n)) * 100}%`,
                background: C.ring,
              }}
            />
            <span
              style={{
                width: `${(product.p / Math.max(1, product.n)) * 100}%`,
                background: "var(--st-missing)",
              }}
            />
          </div>
          <div style={{ marginTop: 7, fontSize: 12, color: C.soft }}>
            <b style={{ color: C.text }}>{pctOf(product.d, product.p, product.n)}%</b> of target
            built
          </div>
        </div>
        {domains.map((d, i) => {
          const marks = d.capabilities.map(capMark);
          const k = counts(marks);
          const [x, y] = pos[i] ?? [0, 0];
          return (
            <DomainRing
              key={d.id}
              domain={d}
              x={x}
              y={y}
              fill={ring(k.d, k.p, k.n)}
              pct={pctOf(k.d, k.p, k.n)}
              dots={d.capabilities.map((c) => ({ mark: capMark(c), on: passes(c) }))}
              onOpen={() => go({ at: "domain", domain: d.id })}
            />
          );
        })}
      </>
    );
  } else if (level.at === "domain") {
    const others = domains.filter((d) => d.id !== domain.id);
    const n = domain.capabilities.length;
    const side = sideColumn(box, others.length);
    const fx = others.length > 0 ? SIDE.x + 72 + 110 : PAD + 110;
    const cards = cardColumns(box, n, fx + 66 + 48, CAP_CARD, side.h);
    stageW = cards.w;
    stageH = Math.max(side.h, cards.h);
    const f: Point = [fx, stageH / 2];
    const oy = (i: number) => side.ys[i] ?? f[1];
    const capPos = cards.pos;
    const k = counts(domain.capabilities.map(capMark));
    stage = (
      <>
        {others.map((d, i) => (
          <Edge
            key={d.id}
            from={[SIDE.x + 22, oy(i)]}
            to={[f[0] - 66, f[1]]}
            width={1}
            opacity={0.5}
          />
        ))}
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: f[0] - 96,
            top: f[1] - 96,
            width: 192,
            height: 192,
            borderRadius: "50%",
            border: "1px dashed var(--st-bar)",
          }}
        />
        {domain.capabilities.map((c, j) => (
          <Edge
            key={c.id}
            from={f}
            to={capPos[j] ?? f}
            color={C.edge}
            opacity={passes(c) ? 1 : 0.25}
          />
        ))}
        {others.map((d, i) => {
          const kk = counts(d.capabilities.map(capMark));
          return (
            <SmallDomain
              key={d.id}
              domain={d}
              x={SIDE.x}
              y={oy(i)}
              fill={ring(kk.d, kk.p, kk.n)}
              pct={pctOf(kk.d, kk.p, kk.n)}
              onOpen={() => go({ at: "domain", domain: d.id })}
            />
          );
        })}
        <FocusRing
          kind="Domain"
          x={f[0]}
          y={f[1]}
          fill={ring(k.d, k.p, k.n)}
          value={`${pctOf(k.d, k.p, k.n)}%`}
          unit="built"
          name={domain.name}
          sub={`${n} capabilities`}
        />
        {domain.capabilities.map((c, j) => {
          const [x, y] = capPos[j] ?? f;
          const sel = picked === c.id;
          const mark = capMark(c);
          return (
            <Fragment key={c.id}>
              <CapabilityCard
                capability={c}
                x={x}
                y={y}
                selected={sel}
                mark={mark}
                faded={!passes(c)}
                legacy={legacy.has(c.id)}
                epicMarks={c.epics.slice(0, 8).map(epicMark)}
                onClick={() =>
                  sel
                    ? go({ at: "capability", domain: domain.id, capability: c.id })
                    : setPicked(c.id)
                }
              />
              {c.state !== "built" && c.epics.length === 0 && (
                <div style={{ position: "absolute", left: x + 12, top: y + CAP_CARD.h - 34 }}>
                  <BreakDownButton projectId={projectId} view={view} capabilityId={c.id} />
                </div>
              )}
            </Fragment>
          );
        })}
      </>
    );
  } else if (capability && level.at === "capability") {
    const r = capability.epics.length;
    const cols = cardColumns(box, r, PAD + 110 + 66 + 48, EPIC_CARD);
    stageW = cols.w;
    stageH = cols.h;
    const cx = PAD + 110;
    const cy = stageH / 2;
    const pos = cols.pos;
    const k = counts(capability.epics.map(epicMark));
    stage = (
      <>
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            left: cx - 92,
            top: cy - 92,
            width: 184,
            height: 184,
            borderRadius: "50%",
            border: "1px dashed var(--st-bar)",
          }}
        />
        {capability.epics.map((e, i) => {
          const proposed = stages(e).includes("proposed");
          return (
            <Edge
              key={e.id}
              from={[cx, cy]}
              to={pos[i] ?? [cx, cy]}
              color={proposed ? C.yes : C.edge}
              dashed={proposed}
            />
          );
        })}
        <FocusRing
          kind="Capability"
          x={cx}
          y={cy}
          fill={ring(k.d, k.p, k.n)}
          value={`${pctOf(k.d, k.p, k.n)}%`}
          unit="built"
          name={capability.name}
          sub={`${r} epics · ${k.d} done, ${k.p} partial, ${r - k.d - k.p} not started`}
        />
        {capability.epics.map((e, i) => {
          const [x, y] = pos[i] ?? [0, 0];
          const st = stages(e);
          const sel = picked === e.id;
          const proposed = st.includes("proposed");
          const n = (s: StoryStage) => st.filter((x) => x === s).length;
          const bars: [number, string][] = [
            [n("merged"), C.muted],
            [n("pr_open"), "var(--st-missing)"],
            [n("in_factory"), "var(--st-mid)"],
            [n("accepted"), C.yes],
            [n("proposed"), "var(--st-rejected)"],
          ];
          return (
            <EpicCard
              key={e.id}
              title={e.title}
              x={x}
              y={y}
              selected={sel}
              proposed={proposed}
              mark={epicMark(e)}
              bars={bars}
              count={st.length}
              onClick={() =>
                sel
                  ? go({ at: "epic", domain: level.domain, capability: capability.id, epic: e.id })
                  : setPicked(e.id)
              }
            />
          );
        })}
      </>
    );
  } else if (epic && capability) {
    const all = epic.stories.map((s) => ({ story: s, stage: storyStage(s, progress[s.id]) }));
    const merged = all.filter((s) => s.stage === "merged").length;
    const counted = all.filter((s) => s.stage !== "rejected" && s.stage !== "closed").length;
    const lanes = laneLayout(box, LANES.length, PAD + 100 + 70);
    stageW = lanes.w;
    stageH = Math.max(box.h, 420);
    const ex = PAD + 100;
    stage = (
      <>
        {LANES.map((l, li) => (
          <Edge
            key={l.label}
            from={[ex + 60, stageH / 2]}
            to={[(lanes.x[li] ?? 0) + lanes.width / 2, 64]}
            color={C.edge}
            opacity={all.some((s) => l.stages.includes(s.stage)) ? 1 : 0.4}
          />
        ))}
        <FocusRing
          kind="Epic"
          x={ex}
          y={stageH / 2}
          size={120}
          fill={ring(merged, 0, Math.max(1, counted))}
          value={`${merged} of ${counted}`}
          unit="stories merged"
          name={epic.title}
          sub={`Epic of ${capability.name}`}
        />
        {LANES.map((l, li) => {
          const items = all.filter((s) => l.stages.includes(s.stage));
          return (
            <Lane
              key={l.label}
              x={lanes.x[li] ?? 0}
              width={lanes.width}
              label={l.label}
              mark={l.mark}
              stories={items.map((s) => s.story)}
              stageOf={(s) => STAGE_MARK[storyStage(s, progress[s.id])]}
              onOpen={() => setPicked(capability.id)}
            />
          );
        })}
      </>
    );
  }

  const crumbs: [string, Level, Kind][] = [];
  if (domain) crumbs.push([domain.name, { at: "domain", domain: domain.id }, "Domain"]);
  if (domain && capability)
    crumbs.push([
      capability.name,
      { at: "capability", domain: domain.id, capability: capability.id },
      "Capability",
    ]);
  if (domain && capability && epic)
    crumbs.push([
      epic.title,
      { at: "epic", domain: domain.id, capability: capability.id, epic: epic.id },
      "Epic",
    ]);
  const crumb = (last: boolean) =>
    ({
      border: 0,
      background: "transparent",
      padding: "4px 2px",
      fontSize: 13,
      color: last ? "var(--foreground)" : "var(--muted-foreground)",
      fontWeight: last ? 600 : 400,
    }) as const;

  // Fitted to the panel so the whole graph shows, then the person's own zoom on top.
  const fit = Math.min(1, box.w / stageW, box.h / stageH);
  const scale = fit * canvas.zoom;
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 px-3.5 pt-3 pb-2.5">
          <nav aria-label="Map location" className="flex min-w-0 flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => go({ at: "product" })}
              style={crumb(crumbs.length === 0)}
            >
              Product
            </button>
            {crumbs.map(([label, to, kind], i) => (
              <span key={label} className="flex items-center gap-1.5">
                <span aria-hidden="true" className="text-muted-foreground/50">
                  /
                </span>
                <button
                  type="button"
                  onClick={() => go(to)}
                  style={{
                    ...crumb(i === crumbs.length - 1),
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <KindTag kind={kind} color="var(--muted-foreground)" />
                  {label}
                </button>
              </span>
            ))}
          </nav>
          <div className="ml-auto">
            <Legend />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Show
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className="h-[26px] rounded-[5px] border border-input bg-background px-2 text-[13px] text-foreground"
            >
              <option value="all">Everything</option>
              <option value="impact">High impact gaps</option>
              <option value="decide">Waiting on your yes</option>
              <option value="partial">Partial only</option>
              <option value="missing">Not started only</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3.5 pb-2.5">
          <span className="text-xs text-muted-foreground">{HINT[level.at]}</span>
          <span className="ml-auto">
            <NeedsYou
              toDecide={scope.reduce((a, c) => a + capabilitySummary(c, progress).toDecide, 0)}
              highGaps={
                scope.filter((c) => capMark(c) !== "done" && c.gap?.impact === "high").length
              }
              onDecide={() => setFilter("decide")}
              onGaps={() => setFilter("impact")}
            />
          </span>
        </div>
        <div
          ref={panel.ref}
          className="relative min-h-[480px] flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
          style={{
            borderTop: "1px solid var(--st-line-soft)",
            backgroundColor: C.stage,
            backgroundImage: "radial-gradient(var(--st-grid) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
            color: C.text,
          }}
          data-testid="studio-nodes"
          {...canvas.handlers}
        >
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: stageW,
              height: stageH,
              transformOrigin: "0 0",
              transform: `translate(${(box.w - stageW * scale) / 2 + canvas.pan.x}px, ${(box.h - stageH * scale) / 2 + canvas.pan.y}px) scale(${scale})`,
            }}
          >
            {stage}
          </div>
          <div
            className="absolute right-3.5 bottom-3 flex flex-col overflow-hidden rounded-md"
            style={{ background: "var(--st-overlay)", border: `1px solid ${C.line}` }}
          >
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => canvas.zoomBy(1.2)}
              className="size-7 text-[15px]"
              style={{ color: C.soft }}
            >
              +
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => canvas.zoomBy(1 / 1.2)}
              className="size-7 text-[15px]"
              style={{ color: C.soft, borderTop: `1px solid ${C.line}` }}
            >
              −
            </button>
            <button
              type="button"
              aria-label="Fit to the panel"
              title="Fit to the panel"
              onClick={canvas.reset}
              className="flex size-7 items-center justify-center"
              style={{ color: C.soft, borderTop: `1px solid ${C.line}` }}
            >
              <Maximize2 className="size-3.5" />
            </button>
          </div>
        </div>
      </div>
      {panelCap && (
        <CapabilityPanel
          key={panelCap.id}
          projectId={projectId}
          view={view}
          capability={panelCap}
          onClose={() =>
            capability
              ? go({ at: "domain", domain: level.at === "product" ? "" : level.domain })
              : setPicked(null)
          }
        />
      )}
    </div>
  );
}
