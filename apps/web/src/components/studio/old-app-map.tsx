import type { StudioLegacyFeature, StudioLegacyModule, StudioView } from "@codefactory/contracts";
import { inFocus, refText } from "@codefactory/contracts";
import { ChevronRight, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { CodeRef, Section } from "./current-state-bits";
import { OUT_OF_FOCUS } from "./focus-bar";
import { NotApplicable } from "./parity-decisions";
import { ScopeLine, scopeWords } from "./scope-editor";
import { StudioSidePanel } from "./side-panel";
import { time } from "./source-rows";
import { Treemap } from "./treemap";

/**
 * The old app as it was read: a box per module, sized by its features, and a tile per feature,
 * sized by the business rules it enforces. Neutral on purpose: this tab is what the old app does,
 * and how it compares with the new one lives in Parity. A tile opens the feature (its rules, the
 * way a person goes through it, the calls it makes); a module's name opens its list.
 */

type Tile = { f: StudioLegacyFeature; m: StudioLegacyModule };
type Open = { kind: "feature"; tile: Tile } | { kind: "module"; module: string } | null;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What reading the old app found, in one line. */
export function oldAppLine(view: StudioView): string {
  const inv = view.legacy.inventory;
  const features = inv.flatMap((m) => m.features);
  const rules = features.reduce((n, f) => n + f.rules.length, 0);
  const contracts = inv.reduce((n, m) => n + m.contracts.length, 0);
  const at = inv
    .map((m) => m.scannedAt)
    .sort()
    .at(-1);
  return [
    plural(inv.length, "module"),
    plural(features.length, "feature"),
    plural(rules, "business rule"),
    plural(contracts, "downstream contract"),
    at ? `read ${time(at)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function OldAppMap({ projectId, view }: { projectId: string; view: StudioView }) {
  const [open, setOpen] = useState<Open>(null);
  const all = view.legacy.inventory;
  const inv = useMemo(() => all.filter((m) => m.features.length > 0), [all]);
  // Kept while the inventory is the same, so the map is laid out again only when it changes.
  const groups = useMemo(
    () =>
      inv.map((m) => ({
        key: m.module,
        label: m.module,
        meta: plural(m.features.length, "feature"),
        items: m.features.map((f) => ({ f, m })),
      })),
    [inv],
  );
  if (inv.length === 0) return null;
  const mod = open?.kind === "module" ? inv.find((m) => m.module === open.module) : undefined;
  const notApplicable = inv.reduce(
    (n, m) => n + m.features.filter((f) => f.treatment === "retire").length,
    0,
  );
  // The open feature as it is now, so a decision on it shows at once.
  const fresh =
    open?.kind === "feature"
      ? inv
          .find((m) => m.module === open.tile.m.module)
          ?.features.find((f) => f.id === open.tile.f.id)
      : undefined;
  return (
    <div className="flex min-h-0">
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-2xs text-muted-foreground">
          Box size is the features in a module; tile size is the rules in a feature.
          {notApplicable > 0 && (
            <>
              {" "}
              <span className="line-through">Struck</span> tiles ({notApplicable}) are marked not
              applicable.
            </>
          )}
        </p>
        <Treemap<Tile>
          label="Old app features by module"
          testId="studio-old-map"
          groups={groups}
          value={(t) => t.f.rules.length}
          tileKey={(t) => `${t.m.module}:${t.f.id}`}
          tileLabel={(t) => t.f.name}
          tileClass={(t) =>
            t.f.treatment === "retire"
              ? "bg-muted/40 text-muted-foreground line-through"
              : inFocus(t.f.scope, view.doc.focus)
                ? "bg-muted text-foreground/80"
                : `bg-muted text-foreground/80 ${OUT_OF_FOCUS}`
          }
          info={(t) => (
            <span>
              <span className="font-medium text-foreground">{t.f.name}</span> · {t.m.module} ·{" "}
              {plural(t.f.rules.length, "rule")} · {scopeWords(t.f.scope)}
              {!inFocus(t.f.scope, view.doc.focus) && " · outside the focus"}
              {t.f.code[0] && <> · {refText(t.f.code[0])}</>}
            </span>
          )}
          hint="Point at a tile to see the feature; click it for its rules, steps and calls. Click a module's name for its list. Matching to the new app and comparing live in Parity."
          onTile={(tile) => setOpen({ kind: "feature", tile })}
          onGroup={(module) => setOpen({ kind: "module", module })}
        />
      </div>
      {open?.kind === "feature" && (
        <FeaturePanel
          projectId={projectId}
          view={view}
          tile={{ f: fresh ?? open.tile.f, m: open.tile.m }}
          onClose={() => setOpen(null)}
        />
      )}
      {mod && (
        <ModulePanel
          mod={mod}
          onFeature={(f) => setOpen({ kind: "feature", tile: { f, m: mod } })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function Head({ title, kind, onClose }: { title: string; kind: string; onClose: () => void }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
      <h3 className="min-w-0 truncate text-sm font-medium" title={title}>
        {title}
      </h3>
      <span className="mr-auto shrink-0 text-2xs text-muted-foreground">{kind}</span>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}

function FeaturePanel({
  projectId,
  view,
  tile,
  onClose,
}: {
  projectId: string;
  view: StudioView;
  tile: Tile;
  onClose: () => void;
}) {
  const { f, m } = tile;
  const calls = f.contractIds
    .map((id) => m.contracts.find((c) => c.id === id))
    .filter((c) => c !== undefined);
  return (
    <StudioSidePanel label={f.name} testId="studio-old-feature">
      <Head title={f.name} kind={`${m.module} · ${f.id}`} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 scroll-thin">
        <div className="space-y-1 py-3">
          {f.summary && <p className="text-xs leading-relaxed">{f.summary}</p>}
          {f.code.slice(0, 3).map((c) => (
            <CodeRef key={refText(c)} at={refText(c)} />
          ))}
          <div className="pt-1">
            <ScopeLine
              projectId={projectId}
              view={view}
              target={{ featureId: f.id }}
              scope={f.scope}
              label={f.name}
            />
          </div>
          <div>
            <NotApplicable projectId={projectId} feature={f} />
          </div>
        </div>
        <Section title="Business rules" count={f.rules.length} empty="No rules were found.">
          <ul className="space-y-2">
            {f.rules.map((r) => (
              <li key={r.id} className="space-y-0.5">
                <p className="text-xs">
                  <span className="mr-1.5 font-mono text-2xs text-muted-foreground">{r.id}</span>
                  {r.status === "changed" && r.newStatement ? r.newStatement : r.statement}
                  {r.status === "retired" && (
                    <span className="ml-1.5 text-2xs text-muted-foreground">(retired)</span>
                  )}
                </p>
                <CodeRef at={refText(r.code)} />
              </li>
            ))}
          </ul>
        </Section>
        <Section
          title="How a person goes through it"
          count={f.steps.length}
          empty="The steps weren't found in the code."
        >
          <ol className="list-decimal space-y-1 pl-4 text-xs">
            {f.steps.map((s, i) => (
              // Steps can repeat word for word, so their place is part of the key.
              // biome-ignore lint/suspicious/noArrayIndexKey: ordered steps
              <li key={i}>{s}</li>
            ))}
          </ol>
        </Section>
        <Section title="Downstream calls" count={calls.length} empty="It calls no other system.">
          <ul className="space-y-1.5">
            {calls.map((c) => (
              <li key={c.id} className="text-xs">
                <span className="font-medium">{c.system || c.name}</span>
                {c.target && <span className="ml-1.5 font-mono text-2xs">{c.target}</span>}
                <span className="block text-2xs text-muted-foreground">
                  {c.id} · {plural(c.fields.length, "field")}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </StudioSidePanel>
  );
}

function ModulePanel({
  mod,
  onFeature,
  onClose,
}: {
  mod: StudioLegacyModule;
  onFeature: (f: StudioLegacyFeature) => void;
  onClose: () => void;
}) {
  const list = [...mod.features].sort((a, b) => b.rules.length - a.rules.length);
  return (
    <StudioSidePanel label={mod.module} testId="studio-old-module">
      <Head title={mod.module} kind={plural(list.length, "feature")} onClose={onClose} />
      <ul className="min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto scroll-thin">
        {list.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              onClick={() => onFeature(f)}
              className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs hover:bg-muted/40"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{f.name}</span>
                <span className="block truncate font-mono text-2xs text-muted-foreground">
                  {refText(f.code[0]) || f.id}
                </span>
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {plural(f.rules.length, "rule")}
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </StudioSidePanel>
  );
}
