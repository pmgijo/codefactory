import type { StudioAppProfile, StudioView } from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CircleX, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { type BuiltCapability, UnitChip, unitKind, unitName } from "./current-state-bits";
import { BuiltCapabilityPanel, UnitPanel } from "./current-state-panels";
import { time } from "./source-rows";
import { usageText } from "./synth-bits";

/**
 * The current-state map once it is made: a summary in plain words, four counts that say what
 * they count, then what is built either by business area (tiles, like the backlog's heatmap) or
 * by part of the repository. A tile or a part opens its detail in the side panel.
 */

type Mode = "areas" | "parts";
type Open = { kind: "capability"; c: BuiltCapability } | { kind: "unit"; module: string } | null;

const SWITCH =
  "flex h-[26px] items-center rounded-[5px] px-2.5 text-xs text-muted-foreground hover:text-foreground";

export function CurrentStateResults({ projectId, view }: { projectId: string; view: StudioView }) {
  const cb = view.doc.codebase;
  const profiles = view.doc.appProfiles;
  const [mode, setMode] = useState<Mode>("areas");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const capabilities = useMemo<BuiltCapability[]>(
    () => (cb?.asIs ?? []).flatMap((d) => d.capabilities.map((c) => ({ ...c, domain: d.name }))),
    [cb],
  );
  if (!cb) return null;
  const needle = q.trim().toLowerCase();
  const capHit = (c: BuiltCapability) =>
    !needle || [c.name, c.summary, c.domain, ...c.units].join(" ").toLowerCase().includes(needle);
  const unitHit = (p: StudioAppProfile) =>
    !needle ||
    [
      p.module,
      p.purpose,
      ...p.features.map((f) => f.name),
      ...p.screens.map((s) => s.name),
      ...p.terms,
    ]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  const sum = (k: "screens" | "endpoints") => profiles.reduce((n, p) => n + p[k].length, 0);
  const stats: [string, number, string][] = [
    ["Parts mapped", cb.units, "Apps, packages or modules, each read by its own agent"],
    ["Capabilities built", capabilities.length, "What the code already does for users"],
    ["Screens", sum("screens"), "Pages and routes users see"],
    ["Endpoints", sum("endpoints"), "APIs, jobs and messages it handles"],
  ];
  const unit = open?.kind === "unit" ? profiles.find((p) => p.module === open.module) : undefined;
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
        <div className="space-y-3 border-b border-border px-5 py-4">
          <div className="flex flex-wrap items-start gap-x-6 gap-y-1">
            <p
              className="min-w-0 flex-1 text-xs leading-relaxed"
              data-testid="current-state-summary"
            >
              Found <b>{capabilities.length} capabilities already built</b> across{" "}
              <b>
                {cb.units} {cb.units === 1 ? "part" : "parts"}
              </b>{" "}
              of this repository, in {cb.asIs.length} business{" "}
              {cb.asIs.length === 1 ? "area" : "areas"}. Synthesize uses these as what is already
              built, then compares your Vision and Sources with them to find the gaps to build.
            </p>
            <Link
              to="/projects/$projectId/studio"
              params={{ projectId }}
              search={{ page: "vision" }}
              className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Next: Vision <ArrowRight className="size-3" />
            </Link>
          </div>
          <dl className="flex flex-wrap divide-x divide-border">
            {stats.map(([label, n, hint]) => (
              <div key={label} className="flex flex-col gap-0.5 px-4 first:pl-0" title={hint}>
                <dd className="text-sm font-semibold tabular-nums">{n.toLocaleString()}</dd>
                <dt className="text-2xs text-muted-foreground">{label}</dt>
              </div>
            ))}
          </dl>
          <p className="text-2xs text-muted-foreground">
            {cb.finishedAt ? `Mapped ${time(cb.finishedAt)}` : "Not finished"}
            {cb.how ? ` · parts found as ${cb.how}` : ""} · last refresh mapped {cb.refreshed} and
            kept {cb.reused} unchanged · {usageText(cb.usage)}
          </p>
          {cb.error && (
            <p className="flex items-center gap-1.5 text-xs text-status-failed">
              <CircleX className="size-3.5 shrink-0" /> {cb.error}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-2.5">
          <div
            className="flex rounded-md border border-border p-0.5"
            role="tablist"
            aria-label="View"
          >
            {(
              [
                ["areas", "By business area"],
                ["parts", "By part of the repo"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                onClick={() => setMode(key)}
                className={cn(SWITCH, mode === key && "bg-accent font-medium text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative ml-auto w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search capabilities and parts"
              placeholder="Search capabilities and parts"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="h-7 pl-7 text-xs"
            />
          </div>
        </div>
        {mode === "areas" ? (
          <Areas
            view={view}
            hit={capHit}
            selected={open?.kind === "capability" ? open.c : null}
            onOpen={(c) => setOpen({ kind: "capability", c })}
          />
        ) : (
          <Parts
            view={view}
            hit={unitHit}
            selected={unit?.module ?? null}
            onOpen={(module) => setOpen({ kind: "unit", module })}
          />
        )}
        <div className="mt-auto flex justify-end px-5 py-4">
          <Link
            to="/projects/$projectId/studio"
            params={{ projectId }}
            search={{ page: "vision" }}
            className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Next: Vision <ArrowRight className="size-3" />
          </Link>
        </div>
      </div>
      {open?.kind === "capability" && (
        <BuiltCapabilityPanel
          key={`${open.c.domain}${open.c.name}`}
          capability={open.c}
          profiles={profiles}
          onUnit={(module) => setOpen({ kind: "unit", module })}
          onClose={() => setOpen(null)}
        />
      )}
      {unit && (
        <UnitPanel
          key={unit.module}
          profile={unit}
          profiles={profiles}
          capabilities={capabilities}
          onUnit={(module) => setOpen({ kind: "unit", module })}
          onCapability={(c) => setOpen({ kind: "capability", c })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function Areas({
  view,
  hit,
  selected,
  onOpen,
}: {
  view: StudioView;
  hit: (c: BuiltCapability) => boolean;
  selected: BuiltCapability | null;
  onOpen: (c: BuiltCapability) => void;
}) {
  const asIs = view.doc.codebase?.asIs ?? [];
  if (asIs.length === 0) {
    return (
      <p className="px-5 py-8 text-xs text-muted-foreground">
        The parts were mapped, but rolling them up into capabilities didn't finish. Refresh tries
        again.
      </p>
    );
  }
  return (
    <div
      className="grid items-start gap-x-5 gap-y-6 px-5 pt-2 pb-4"
      style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}
      data-testid="current-state-areas"
    >
      {asIs.map((d) => {
        const caps = d.capabilities.map((c) => ({ ...c, domain: d.name })).filter(hit);
        if (caps.length === 0) return null;
        return (
          <section key={d.name} aria-label={d.name} className="flex flex-col gap-2">
            <header className="flex items-baseline gap-2 border-b border-border pb-1.5">
              <h3 className="min-w-0 flex-1 truncate text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                {d.name}
              </h3>
              <span className="text-2xs text-muted-foreground tabular-nums">
                {caps.length} built
              </span>
            </header>
            {caps.map((c) => {
              const on = selected?.name === c.name && selected.domain === c.domain;
              return (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => onOpen(c)}
                  className="flex flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-[filter] hover:brightness-110"
                  style={{
                    background: "var(--st-card)",
                    border: `1px solid ${on ? "var(--st-done)" : "var(--st-line)"}`,
                  }}
                >
                  <span className="flex items-start gap-2">
                    <span
                      className="mt-1 size-1.5 shrink-0 rounded-full"
                      style={{ background: "var(--st-done)" }}
                    />
                    <span className="line-clamp-2 text-xs leading-tight font-medium">{c.name}</span>
                  </span>
                  {c.summary && (
                    <span className="line-clamp-2 pl-3.5 text-2xs text-muted-foreground">
                      {c.summary}
                    </span>
                  )}
                  {c.units.length > 0 && (
                    <span className="flex flex-wrap gap-1 pl-3.5">
                      {c.units.slice(0, 2).map((u) => (
                        <UnitChip key={u} module={u} />
                      ))}
                      {c.units.length > 2 && (
                        <span className="text-2xs text-muted-foreground">
                          +{c.units.length - 2}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function Parts({
  view,
  hit,
  selected,
  onOpen,
}: {
  view: StudioView;
  hit: (p: StudioAppProfile) => boolean;
  selected: string | null;
  onOpen: (module: string) => void;
}) {
  const cb = view.doc.codebase;
  const rows = view.doc.appProfiles.filter(hit);
  return (
    <div className="px-5 pb-2" data-testid="current-state-parts">
      <div className="grid grid-cols-[minmax(0,1.2fr)_5rem_minmax(0,2fr)_auto] gap-x-4 border-b border-border px-2 pb-1.5 text-3xs font-medium tracking-wide text-muted-foreground uppercase">
        <span>Part</span>
        <span>Kind</span>
        <span>What it does</span>
        <span className="text-right">Features · screens · endpoints</span>
      </div>
      <ul className="flex flex-col">
        {rows.map((p) => {
          const fresh = cb?.startedAt ? p.at >= cb.startedAt : false;
          return (
            <li key={p.module}>
              <button
                type="button"
                onClick={() => onOpen(p.module)}
                className={cn(
                  "grid w-full grid-cols-[minmax(0,1.2fr)_5rem_minmax(0,2fr)_auto] items-center gap-x-4 border-b border-border px-2 py-2 text-left hover:bg-accent/50",
                  selected === p.module && "bg-accent",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    title={
                      p.status === "failed"
                        ? "Couldn't be mapped"
                        : fresh
                          ? "Mapped in the last refresh"
                          : "Unchanged, kept"
                    }
                    style={{
                      background:
                        p.status === "failed"
                          ? "var(--status-failed)"
                          : fresh
                            ? "var(--st-factory)"
                            : "var(--st-missing)",
                    }}
                  />
                  <span className="truncate text-xs font-medium">{unitName(p.module)}</span>
                </span>
                <span className="text-2xs text-muted-foreground">{unitKind(p.module)}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {p.status === "failed" ? (p.error ?? "Couldn't be mapped") : p.purpose}
                </span>
                <span className="text-right text-2xs text-muted-foreground tabular-nums">
                  {p.features.length} · {p.screens.length} · {p.endpoints.length}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="pt-2 text-2xs text-muted-foreground">
        <span
          className="mr-1 inline-block size-1.5 rounded-full"
          style={{ background: "var(--st-factory)" }}
        />
        mapped in the last refresh
        <span
          className="mr-1 ml-3 inline-block size-1.5 rounded-full"
          style={{ background: "var(--st-missing)" }}
        />
        unchanged, kept
      </p>
    </div>
  );
}
