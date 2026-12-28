import type { StudioAppProfile, StudioView } from "@codefactory/contracts";
import { CircleX, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { type BuiltCapability, mainParts, unitName } from "./current-state-bits";
import { BuiltCapabilityPanel, UnitPanel } from "./current-state-panels";
import { time } from "./source-rows";
import { usageText } from "./synth-bits";

/** The map's counts, when it was made, and why it stopped if it did, in one line of meta. */
export function CurrentStateFacts({ view }: { view: StudioView }) {
  const cb = view.doc.codebase;
  if (!cb || cb.status === "indexing") return null;
  const count = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;
  const sum = (k: "screens" | "endpoints") =>
    view.doc.appProfiles.reduce((n, p) => n + p[k].length, 0);
  const caps = cb.asIs.flatMap((d) => d.capabilities);
  const loose = caps.filter((c) => c.unfinished.length > 0).length;
  const files = view.doc.appProfiles.reduce((n, p) => n + p.codeFiles, 0);
  const read = view.doc.appProfiles.reduce((n, p) => n + p.filesRead, 0);
  return (
    <>
      <p
        className="text-2xs text-muted-foreground"
        data-testid="current-state-summary"
        title={`The last refresh mapped ${cb.refreshed} and kept ${cb.reused} · ${usageText(cb.usage)}`}
      >
        {[
          `${caps.length} ${caps.length === 1 ? "capability" : "capabilities"}${loose ? `, ${loose} with something unfinished` : ""}`,
          files > 0 ? `${read.toLocaleString()} of ${files.toLocaleString()} code files read` : "",
          count(cb.units, "part"),
          count(sum("screens"), "screen"),
          count(sum("endpoints"), "endpoint"),
          cb.finishedAt ? `read ${time(cb.finishedAt)}` : "not finished",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {cb.error && (
        <p className="flex items-center gap-1.5 text-xs text-status-failed">
          <CircleX className="size-3.5 shrink-0" /> {cb.error}
        </p>
      )}
    </>
  );
}

/**
 * The current-state map once it is made: what is built, either by feature (tiles, like the backlog's heatmap)
 * or by part of the repository. A tile or a part opens its detail in the side panel.
 */

/** The parts table's columns, shared by its header and rows so they line up. */
const PART_COLS = "grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)_3.5rem_3.5rem_3.5rem] gap-x-4";

type Mode = "areas" | "parts";
type Open = { kind: "capability"; c: BuiltCapability } | { kind: "unit"; module: string } | null;

const SWITCH =
  "flex h-[26px] items-center rounded-[5px] px-2.5 text-xs text-muted-foreground hover:text-foreground";

export function CurrentStateResults({ view }: { view: StudioView }) {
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
  const unit = open?.kind === "unit" ? profiles.find((p) => p.module === open.module) : undefined;
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
        <div className="flex flex-wrap items-center gap-2 px-5 py-3">
          <div
            className="flex rounded-md border border-border p-0.5"
            role="tablist"
            aria-label="View"
          >
            {(
              [
                ["areas", "By feature"],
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
      className="px-5 pt-1 pb-4 [column-gap:1.25rem] [columns:240px]"
      data-testid="current-state-areas"
    >
      {asIs.map((d) => {
        const caps = d.capabilities.map((c) => ({ ...c, domain: d.name })).filter(hit);
        if (caps.length === 0) return null;
        return (
          <section
            key={d.name}
            aria-label={d.name}
            className="mb-6 flex break-inside-avoid flex-col gap-1.5"
          >
            <header className="flex items-baseline gap-2 border-b border-border pb-1.5">
              <h3 className="min-w-0 flex-1 truncate text-xs font-medium">{d.name}</h3>
              <span className="text-2xs text-muted-foreground tabular-nums">
                {caps.length} {caps.length === 1 ? "capability" : "capabilities"}
              </span>
            </header>
            {caps.map((c) => {
              const on = selected?.name === c.name && selected.domain === c.domain;
              return (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => onOpen(c)}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-md border px-2.5 py-1.5 text-left transition-colors hover:bg-accent/60",
                    on ? "border-primary/60 bg-accent/60" : "border-border",
                  )}
                >
                  <span className="line-clamp-2 text-xs font-medium">{c.name}</span>
                  {c.summary && (
                    <span className="line-clamp-2 text-2xs text-muted-foreground">{c.summary}</span>
                  )}
                  {c.unfinished.length > 0 && (
                    <span
                      className="line-clamp-2 text-2xs text-status-waiting"
                      title={c.unfinished.join("\n")}
                    >
                      {c.unfinished.length} unfinished: {c.unfinished[0]}
                    </span>
                  )}
                  {mainParts(c.units).length > 0 && (
                    <span className="truncate text-2xs text-muted-foreground">
                      {mainParts(c.units).join(" · ")}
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
      <div
        className={cn(
          "grid border-b border-border pb-1.5 text-2xs text-muted-foreground",
          PART_COLS,
        )}
      >
        <span>Part</span>
        <span>What it does</span>
        <span className="text-right">Features</span>
        <span className="text-right">Screens</span>
        <span className="text-right">Endpoints</span>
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
                  "grid w-full items-center border-b border-border py-2 text-left hover:bg-accent/50",
                  PART_COLS,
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
                <span className="truncate text-xs text-muted-foreground">
                  {p.status === "failed"
                    ? (p.error ?? "Couldn't be mapped")
                    : p.files === 0
                      ? "Empty folder, nothing to map"
                      : p.purpose.replaceAll("`", "")}
                </span>
                {[p.features, p.screens, p.endpoints].map((list, i) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: three fixed columns.
                    key={i}
                    className="text-right text-2xs text-muted-foreground tabular-nums"
                  >
                    {list.length}
                  </span>
                ))}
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
