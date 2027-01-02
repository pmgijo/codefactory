import type { StudioAppProfile, StudioCodeItem } from "@codefactory/contracts";
import { X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type BuiltCapability,
  Chip,
  CodeRef,
  links,
  MethodBadge,
  ownParts,
  Section,
  splitEndpoint,
  UnitChip,
  unitKind,
  unitName,
} from "./current-state-bits";
import { StudioSidePanel } from "./side-panel";

function PanelHead({
  kind,
  title,
  onClose,
}: {
  kind?: string;
  title: string;
  onClose: () => void;
}) {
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

/** How many unfinished items show before "N more". */
const UNFINISHED_SHOWN = 6;

/**
 * What of a capability is started but doesn't work yet: the read's own lines for it, then what its
 * parts' reads found unfinished in the same files, with file and line.
 */
export function unfinishedOf(
  capability: BuiltCapability,
  profiles: StudioAppProfile[],
): { text: string; at?: string }[] {
  const files = new Set(capability.at.map((a) => a.split(":")[0]));
  const seen = new Set<string>();
  const out: { text: string; at?: string }[] = [];
  const add = (text: string, at?: string) => {
    const key = text.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ text: text.trim(), at });
  };
  for (const u of capability.unfinished) add(u);
  for (const p of profiles) {
    if (!capability.units.includes(p.module)) continue;
    for (const i of p.unfinished) if (files.has(i.at.split(":")[0])) add(i.name, i.at);
  }
  return out;
}

function Unfinished({ items }: { items: { text: string; at?: string }[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, UNFINISHED_SHOWN);
  return (
    <div className="space-y-1.5" data-testid="studio-built-unfinished">
      <h4 className="text-xs font-medium text-status-waiting">What's unfinished</h4>
      <ul className="flex flex-col gap-1.5 border-l-2 border-status-waiting/50 pl-2.5">
        {shown.map((i) => (
          <li key={`${i.text}${i.at ?? ""}`} className="flex min-w-0 flex-col">
            <span className="text-xs">{i.text}</span>
            {i.at && <CodeRef at={i.at} />}
          </li>
        ))}
      </ul>
      {items.length > UNFINISHED_SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="text-2xs text-muted-foreground hover:text-foreground"
        >
          {all ? "Show fewer" : `${items.length - UNFINISHED_SHOWN} more`}
        </button>
      )}
    </div>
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
  const parts = ownParts(capability.units);
  // The features of its parts that sit in the same files, as what the capability is made of.
  const files = new Set(capability.at.map((a) => a.split(":")[0]));
  const features = profiles
    .filter((p) => capability.units.includes(p.module))
    .flatMap((p) => p.features.map((f) => ({ ...f, unit: p.module })))
    .filter((f) => files.has(f.at.split(":")[0]))
    .slice(0, 12);
  const unfinished = unfinishedOf(capability, profiles);
  return (
    <StudioSidePanel label={capability.name} testId="studio-built-panel">
      <PanelHead title={capability.name} onClose={onClose} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 scroll-thin">
        <div className="space-y-1">
          <p className="text-2xs text-muted-foreground">
            {unfinished.length > 0 ? "Partly built" : "Built"} · {capability.domain}
          </p>
          {capability.summary && <p className="text-xs">{capability.summary}</p>}
        </div>
        {unfinished.length > 0 && <Unfinished items={unfinished} />}
        {parts.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-xs font-medium">Built in</h4>
            <div className="flex flex-wrap gap-1.5">
              {parts.map((u) => (
                <UnitChip key={u} module={u} onOpen={known.has(u) ? onUnit : undefined} />
              ))}
            </div>
          </div>
        )}
        <div className="space-y-1.5">
          <h4 className="text-xs font-medium">Where in the code</h4>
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
            <h4 className="text-xs font-medium">Features in those files</h4>
            <Items items={features} />
          </div>
        )}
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
            p.purpose && <p className="text-xs">{p.purpose.replaceAll("`", "")}</p>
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
                  className="flex w-full items-center gap-2 rounded-[4px] py-0.5 text-left text-xs hover:underline"
                >
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="max-w-[45%] shrink-0 truncate text-2xs text-muted-foreground">
                    {c.domain}
                  </span>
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
