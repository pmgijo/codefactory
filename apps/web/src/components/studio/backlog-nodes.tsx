import type { StudioCapability, StudioEpic, StudioView } from "@codefactory/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { capabilitySummary, type StoryStage, storyStage } from "@/lib/studio-backlog";
import { isGap, legacyFeatures } from "@/lib/studio-legacy";
import { useCanvas } from "./backlog-map";
import { CapabilityPanel } from "./capability-panel";
import { CapabilityCard, EpicCard } from "./node-cards";
import { C, Edge, FocusRing, type Mark, pctOf, rad, ring, STAGE } from "./node-parts";
import { DomainRing, Lane, Legend, MiniMap, SmallDomain } from "./node-widgets";

type Level =
  | { at: "product" }
  | { at: "domain"; domain: string }
  | { at: "capability"; domain: string; capability: string }
  | { at: "epic"; domain: string; capability: string; epic: string };

type Filter = "all" | "impact" | "partial" | "missing";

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

/** The stage scaled to fit its box (as far as 115%), times the person's own zoom. */
function useFit() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setFit(Math.max(0.4, Math.min(1.15, el.clientWidth / STAGE.w, el.clientHeight / STAGE.h)));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  return { ref, fit };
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
  const canvas = useCanvas();
  const box = useFit();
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

  let stage: ReactNode = null;
  if (!domain) {
    const center: [number, number] = [500, 312];
    const pos = domains.map((_, i): [number, number] => {
      const a = rad(-90 + (i * 360) / Math.max(1, domains.length));
      return [center[0] + 345 * Math.cos(a), center[1] + 205 * Math.sin(a)];
    });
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
            border: "1px solid #2e3034",
            boxShadow: "0 18px 50px rgba(0,0,0,0.5)",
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
              background: "#2a2c30",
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
                background: "#62666d",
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
    const f: [number, number] = [250, 318];
    const others = domains.filter((d) => d.id !== domain.id);
    const oy = (i: number) =>
      others.length === 1 ? f[1] : 46 + (i * 548) / Math.max(1, others.length - 1);
    const n = domain.capabilities.length;
    const span = n > 5 ? 150 : 130;
    const capPos = domain.capabilities.map((_, j): [number, number] => {
      const a = rad(-span / 2 + (n === 1 ? span / 2 : (j * span) / (n - 1)));
      return [f[0] + 395 * Math.cos(a), f[1] + 250 * Math.sin(a)];
    });
    const k = counts(domain.capabilities.map(capMark));
    stage = (
      <>
        {others.map((d, i) => (
          <Edge key={d.id} from={[48, oy(i)]} to={f} width={1} opacity={0.7} />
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
            border: "1px dashed #2a2c30",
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
              x={48}
              y={oy(i)}
              fill={ring(kk.d, kk.p, kk.n)}
              pct={pctOf(kk.d, kk.p, kk.n)}
              onOpen={() => go({ at: "domain", domain: d.id })}
            />
          );
        })}
        <FocusRing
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
            <CapabilityCard
              key={c.id}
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
          );
        })}
      </>
    );
  } else if (capability && level.at === "capability") {
    const cx = 160;
    const cy = 320;
    const r = capability.epics.length;
    const gap = Math.min(80, 580 / Math.max(1, r));
    const pos = capability.epics.map((_, i): [number, number] => [
      480,
      cy + (i - (r - 1) / 2) * gap,
    ]);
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
            border: "1px dashed #2a2c30",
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
            [n("pr_open"), "#62666d"],
            [n("in_factory"), "#4a4d52"],
            [n("accepted"), C.yes],
            [n("proposed"), "#34363a"],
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
    stage = (
      <>
        {LANES.map((l, li) => (
          <Edge
            key={l.label}
            from={[104, 320]}
            to={[238 + li * 152 + 70, 64]}
            color={C.edge}
            opacity={all.some((s) => l.stages.includes(s.stage)) ? 1 : 0.4}
          />
        ))}
        <FocusRing
          x={104}
          y={320}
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
              x={238 + li * 152}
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

  const crumbs: [string, Level][] = [];
  if (domain) crumbs.push([domain.name, { at: "domain", domain: domain.id }]);
  if (domain && capability)
    crumbs.push([
      capability.name,
      { at: "capability", domain: domain.id, capability: capability.id },
    ]);
  if (domain && capability && epic)
    crumbs.push([
      epic.title,
      { at: "epic", domain: domain.id, capability: capability.id, epic: epic.id },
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
            {crumbs.map(([label, to], i) => (
              <span key={label} className="flex items-center gap-1.5">
                <span aria-hidden="true" className="text-muted-foreground/50">
                  /
                </span>
                <button type="button" onClick={() => go(to)} style={crumb(i === crumbs.length - 1)}>
                  {label}
                </button>
              </span>
            ))}
          </nav>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            Show
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
              className="h-[26px] rounded-[5px] border border-input bg-background px-2 text-[13px] text-foreground"
            >
              <option value="all">Everything</option>
              <option value="impact">High impact gaps</option>
              <option value="partial">Partial only</option>
              <option value="missing">Not started only</option>
            </select>
          </label>
        </div>
        <div
          ref={box.ref}
          className="relative mx-4 mb-4 min-h-[480px] flex-1 cursor-grab overflow-hidden rounded-lg active:cursor-grabbing"
          style={{
            border: "1px solid #1f2023",
            backgroundColor: C.stage,
            backgroundImage: "radial-gradient(rgba(255,255,255,0.055) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
            color: C.text,
          }}
          data-testid="studio-nodes"
          {...canvas.handlers}
        >
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              width: STAGE.w,
              height: STAGE.h,
              transform: `translate(calc(-50% + ${canvas.pan.x}px), calc(-50% + ${canvas.pan.y}px)) scale(${box.fit * canvas.zoom})`,
              transformOrigin: "50% 50%",
            }}
          >
            {stage}
          </div>
          <Legend />
          <div className="absolute right-3.5 bottom-3 flex items-end gap-2.5">
            <MiniMap
              domains={domains}
              current={domain?.id ?? null}
              pct={(d) => {
                const k = counts(d.capabilities.map(capMark));
                return pctOf(k.d, k.p, k.n);
              }}
            />
            <div
              className="flex flex-col overflow-hidden rounded-md"
              style={{ background: "rgba(20,22,27,0.92)", border: `1px solid ${C.line}` }}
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
            </div>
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
