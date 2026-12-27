import type { StudioAppProfile, StudioCodeItem } from "@codefactory/contracts";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  type BuiltCapability,
  Chip,
  CodeRef,
  links,
  MethodBadge,
  Section,
  splitEndpoint,
  UnitChip,
  unitKind,
  unitName,
} from "./current-state-bits";
import { StudioSidePanel } from "./side-panel";

function PanelHead({ kind, title, onClose }: { kind: string; title: string; onClose: () => void }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
      <span className="shrink-0 text-3xs font-semibold tracking-wider text-muted-foreground uppercase">
        {kind}
      </span>
      <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h3>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}

function Items({ items }: { items: StudioCodeItem[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((i) => (
        <li key={`${i.name}${i.at}`} className="flex min-w-0 flex-col">
          <span className="text-xs">{i.name}</span>
          <CodeRef at={i.at} />
        </li>
      ))}
    </ul>
  );
}

/** A capability that is already built: which parts do it and where in the code. */
export function BuiltCapabilityPanel({
  capability,
  profiles,
  onUnit,
  onClose,
}: {
  capability: BuiltCapability;
  profiles: StudioAppProfile[];
  onUnit: (module: string) => void;
  onClose: () => void;
}) {
  const known = new Set(profiles.map((p) => p.module));
  // The features of its parts that sit in the same files, as what the capability is made of.
  const files = new Set(capability.at.map((a) => a.split(":")[0]));
  const features = profiles
    .filter((p) => capability.units.includes(p.module))
    .flatMap((p) => p.features.map((f) => ({ ...f, unit: p.module })))
    .filter((f) => files.has(f.at.split(":")[0]))
    .slice(0, 12);
  return (
    <StudioSidePanel label={capability.name} testId="studio-built-panel">
      <PanelHead kind="Built" title={capability.name} onClose={onClose} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 scroll-thin">
        <div className="space-y-1">
          <p className="text-2xs text-muted-foreground">
            Already in the code · {capability.domain}
          </p>
          {capability.summary && <p className="text-xs">{capability.summary}</p>}
        </div>
        <div className="space-y-1.5">
          <h4 className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
            Done in
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {capability.units.map((u) => (
              <UnitChip key={u} module={u} onOpen={known.has(u) ? onUnit : undefined} />
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <h4 className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
            Where in the code
          </h4>
          {capability.at.length > 0 ? (
            <div className="flex flex-col items-start">
              {capability.at.map((a) => (
                <CodeRef key={a} at={a} />
              ))}
            </div>
          ) : (
            <p className="text-2xs text-muted-foreground">No file named for it.</p>
          )}
        </div>
        {features.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-2xs font-medium tracking-wide text-muted-foreground uppercase">
              Features in those files
            </h4>
            <Items items={features} />
          </div>
        )}
        <p className="text-2xs text-muted-foreground">
          Synthesize counts this as built, so it plans only what the vision and sources still need.
        </p>
      </div>
    </StudioSidePanel>
  );
}

/** One part of the repository: what it does, its screens, endpoints, data and links. */
export function UnitPanel({
  profile: p,
  profiles,
  capabilities,
  onUnit,
  onCapability,
  onClose,
}: {
  profile: StudioAppProfile;
  profiles: StudioAppProfile[];
  capabilities: BuiltCapability[];
  onUnit: (module: string) => void;
  onCapability: (c: BuiltCapability) => void;
  onClose: () => void;
}) {
  const known = new Set(profiles.map((o) => o.module));
  const { uses, usedBy } = links(profiles, p);
  const mine = capabilities.filter((c) => c.units.includes(p.module));
  return (
    <StudioSidePanel label={unitName(p.module)} testId="studio-unit-panel">
      <PanelHead kind={unitKind(p.module)} title={unitName(p.module)} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 scroll-thin">
        <div className="space-y-1 pb-3">
          <p className="text-2xs text-muted-foreground">
            {p.files.toLocaleString()} files
            {p.status === "failed" ? " · couldn't be mapped, Refresh tries again" : ""}
          </p>
          {p.status === "failed" ? (
            <p className="text-xs text-status-failed">{p.error}</p>
          ) : (
            p.purpose && <p className="text-xs leading-relaxed">{p.purpose}</p>
          )}
        </div>
        <Section
          title="Capabilities"
          count={mine.length}
          empty="Not part of any capability on the map."
        >
          <ul className="flex flex-col gap-1">
            {mine.map((c) => (
              <li key={`${c.domain}${c.name}`}>
                <button
                  type="button"
                  onClick={() => onCapability(c)}
                  className="flex w-full items-center gap-2 rounded-[4px] px-1 py-0.5 text-left text-xs hover:bg-accent"
                >
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ background: "var(--st-done)" }}
                  />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="text-2xs text-muted-foreground">{c.domain}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Features" count={p.features.length} empty="No features found.">
          <Items items={p.features} />
        </Section>
        <Section
          title="Screens and routes"
          count={p.screens.length}
          empty="No screens: likely a service or library."
        >
          <Items items={p.screens} />
        </Section>
        <Section title="API endpoints" count={p.endpoints.length} empty="No endpoints found.">
          <ul className="flex flex-col gap-1">
            {p.endpoints.map((e) => {
              const { method, path } = splitEndpoint(e.name);
              return (
                <li key={`${e.name}${e.at}`} className="flex min-w-0 items-start gap-2">
                  <MethodBadge method={method} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-mono text-2xs">{path}</span>
                    <CodeRef at={e.at} />
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
        <Section title="Data" count={p.entities.length} empty="No data kept here.">
          <div className="flex flex-wrap gap-1.5">
            {p.entities.map((e) => (
              <span key={e.name} title={e.at || undefined}>
                <Chip>{e.name}</Chip>
              </span>
            ))}
          </div>
        </Section>
        <Section
          title="Outside systems"
          count={p.integrations.length}
          empty="Calls no outside systems."
        >
          <Items items={p.integrations} />
        </Section>
        <Section title="Uses" count={uses.length} empty="Uses no other part of the repo.">
          <div className="flex flex-wrap gap-1.5">
            {uses.map((u) => (
              <UnitChip key={u} module={u} onOpen={known.has(u) ? onUnit : undefined} />
            ))}
          </div>
        </Section>
        <Section title="Used by" count={usedBy.length} empty="No other part uses it.">
          <div className="flex flex-wrap gap-1.5">
            {usedBy.map((u) => (
              <UnitChip key={u} module={u} onOpen={onUnit} />
            ))}
          </div>
        </Section>
        <Section
          title="Business words"
          count={p.terms.length}
          empty="None found."
          defaultOpen={false}
        >
          <div className="flex flex-wrap gap-1.5">
            {p.terms.map((t) => (
              <Chip key={t}>{t}</Chip>
            ))}
          </div>
        </Section>
      </div>
    </StudioSidePanel>
  );
}
