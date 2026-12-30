import type {
  StudioCapability,
  StudioContract,
  StudioLegacyFeature,
  StudioLegacyRule,
  StudioView,
} from "@codefactory/contracts";
import { ChevronRight, History } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStudioAction } from "@/lib/studio";
import { capabilityLegacy, isGap, type LegacyCoverage, legacyCoverage } from "@/lib/studio-legacy";
import { cn } from "@/lib/utils";

const at = (c: { path: string; line: number | null } | null) =>
  c ? `${c.path}${c.line ? `:${c.line}` : ""}` : "";

/** Rules and contracts covered under a capability, in one line. */
export function CoverageLine({
  cov,
  compared = true,
}: {
  cov: LegacyCoverage;
  /** Whether the two apps have been compared: until then no rule is a gap or covered yet. */
  compared?: boolean;
}) {
  const merged = cov.contracts.filter((c) => c.state === "merged").length;
  if (!compared)
    return (
      <p className="text-2xs text-muted-foreground" data-testid="studio-legacy-coverage">
        {cov.features.toLocaleString()} features, {cov.rules.toLocaleString()} rules · not compared
        with the new app yet
      </p>
    );
  return (
    <p className="text-2xs text-muted-foreground" data-testid="studio-legacy-coverage">
      {cov.rules} rules: <span className="text-status-done">{cov.covered} covered</span>,{" "}
      {cov.retired} retired,{" "}
      <span className={cov.gaps ? "text-amber-400" : ""}>{cov.gaps} gaps</span>
      {cov.contracts.length > 0 &&
        ` · ${cov.contracts.length} contracts, ${merged} with the contract test merged`}
    </p>
  );
}

/** One rule: its id, statement and code, and keep, change or retire. */
function Rule({ projectId, rule }: { projectId: string; rule: StudioLegacyRule }) {
  const [editing, setEditing] = useState<"changed" | "retired" | null>(null);
  const [value, setValue] = useState("");
  const set = useStudioAction(
    projectId,
    (
      c,
      id,
      req: { status: "keep" | "changed" | "retired"; newStatement?: string; reason?: string },
    ) => c.studio.updateLegacyRule(id, rule.id, req),
  );
  return (
    <li className="space-y-1 text-2xs">
      <p className={cn(rule.status === "retired" && "text-muted-foreground line-through")}>
        <span className="font-mono text-muted-foreground">{rule.id}</span> {rule.statement}
      </p>
      {rule.status === "changed" && <p className="pl-3">Now: {rule.newStatement}</p>}
      {rule.status === "retired" && (
        <p className="pl-3 text-muted-foreground">Retired: {rule.reason}</p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 pl-3 text-muted-foreground">
        {rule.code && <span className="font-mono">{at(rule.code)}</span>}
        {rule.status !== "keep" && (
          <button
            type="button"
            className="hover:text-foreground"
            onClick={() => set.mutate({ status: "keep" })}
          >
            Keep as it was
          </button>
        )}
        {rule.status !== "changed" && (
          <button
            type="button"
            className="hover:text-foreground"
            onClick={() => setEditing("changed")}
          >
            Change
          </button>
        )}
        {rule.status !== "retired" && (
          <button
            type="button"
            className="hover:text-foreground"
            onClick={() => setEditing("retired")}
          >
            Retire
          </button>
        )}
      </div>
      {editing && (
        <form
          className="flex gap-1.5 pl-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!value.trim()) return;
            set.mutate(
              editing === "changed"
                ? { status: "changed", newStatement: value.trim() }
                : { status: "retired", reason: value.trim() },
              { onSuccess: () => setEditing(null) },
            );
          }}
        >
          <Input
            aria-label={
              editing === "changed" ? `New rule for ${rule.id}` : `Why ${rule.id} is retired`
            }
            placeholder={editing === "changed" ? "What the rule says now" : "Why it goes"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="h-6 text-2xs"
          />
          <Button type="submit" size="xs">
            Save
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </form>
      )}
    </li>
  );
}

function Contract({ contract }: { contract: StudioContract }) {
  return (
    <li className="text-2xs">
      <p>
        <span className="font-mono text-muted-foreground">{contract.id}</span> {contract.name}
        {contract.target && <span className="text-muted-foreground"> → {contract.target}</span>}
      </p>
      <ul className="pl-3 text-muted-foreground">
        {contract.fields.map((f) => (
          <li key={f.name}>
            <span className="font-mono">{f.name}</span>
            {f.type && ` ${f.type}`}
            {f.values.length > 0 && `: ${f.values.join(" | ")}`}
            {f.mapsFrom && ` ← ${f.mapsFrom}`}
          </li>
        ))}
      </ul>
    </li>
  );
}

/** A legacy feature: carry it over (to an epic) or retire it, its rules and its contracts. */
function Feature({
  projectId,
  capability,
  feature,
  contracts,
}: {
  projectId: string;
  capability: StudioCapability;
  feature: StudioLegacyFeature;
  contracts: StudioContract[];
}) {
  const [open, setOpen] = useState(false);
  const set = useStudioAction(
    projectId,
    (c, id, req: { treatment?: "carry" | "retire" | null; epicId?: string | null }) =>
      c.studio.updateLegacyFeature(id, feature.id, req),
  );
  const gap = isGap(feature);
  return (
    <li className="border-b border-border py-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 text-left text-xs"
      >
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="font-mono text-2xs text-muted-foreground">{feature.id}</span>{" "}
          {feature.name}
        </span>
        {gap ? (
          <span className="text-2xs text-amber-400">Gap</span>
        ) : (
          <span className="text-2xs text-muted-foreground">
            {feature.treatment === "retire" ? "Retired" : "Carried over"}
          </span>
        )}
      </button>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-5">
        <fieldset
          className="m-0 flex rounded-md border border-input p-0.5"
          aria-label={`Treatment of ${feature.name}`}
        >
          {(
            [
              ["carry", "Carry over"],
              ["retire", "Retire"],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              type="button"
              aria-pressed={feature.treatment === t}
              onClick={() => set.mutate({ treatment: feature.treatment === t ? null : t })}
              className={cn(
                "h-5.5 rounded-[4px] px-1.5 text-2xs text-muted-foreground",
                feature.treatment === t && "bg-accent font-medium text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </fieldset>
        {feature.treatment === "carry" && (
          <select
            aria-label={`Epic that builds ${feature.name}`}
            className="h-6 max-w-56 rounded-md border border-input bg-transparent px-1.5 text-2xs"
            value={feature.epicId ?? ""}
            onChange={(e) => set.mutate({ epicId: e.target.value || null })}
          >
            <option value="">No epic yet (a gap)</option>
            {capability.epics.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2 pl-5">
          {feature.summary && <p className="text-2xs text-muted-foreground">{feature.summary}</p>}
          {feature.code.length > 0 && (
            <p className="font-mono text-2xs text-muted-foreground">
              {feature.code.map(at).join(", ")}
            </p>
          )}
          <ul className="space-y-1.5">
            {feature.rules.map((r) => (
              <Rule key={r.id} projectId={projectId} rule={r} />
            ))}
          </ul>
          {contracts.length > 0 && (
            <ul className="space-y-1">
              {contracts.map((c) => (
                <Contract key={c.id} contract={c} />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The legacy side of a capability: what the old app does here (features, each with its
 * business rules and the calls it makes), how each is treated, and how much is covered. Shown
 * only when the project has a legacy source.
 */
export function LegacyPanel({
  projectId,
  view,
  capability,
}: {
  projectId: string;
  view: StudioView;
  capability: StudioCapability;
}) {
  const rows = capabilityLegacy(view, capability);
  if (!view.legacy.sourceId || rows.length === 0) return null;
  const cov = legacyCoverage(view, capability.id);
  return (
    <section className="space-y-1.5" data-testid="studio-legacy-panel">
      <header className="flex items-center gap-1.5">
        <History className="size-3.5 text-muted-foreground" />
        <h4 className="text-xs font-semibold">In the old app</h4>
      </header>
      <CoverageLine cov={cov} />
      <ul className="border-t border-border">
        {rows.map(({ module, feature }) => (
          <Feature
            key={feature.id}
            projectId={projectId}
            capability={capability}
            feature={feature}
            contracts={module.contracts.filter((c) => feature.contractIds.includes(c.id))}
          />
        ))}
      </ul>
    </section>
  );
}
