import type { StudioFocus, StudioView } from "@codefactory/contracts";
import { inFocus, scopeChoices } from "@codefactory/contracts";
import { ChevronDown, Crosshair, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useStudioAction } from "@/lib/studio";
import { allScopes, ScopeEditor, scopeWords } from "./scope-editor";

/**
 * The project's focus, above What exists' three tabs: the part of the business the new app
 * serves, when the old app does more. Set in one place, it fades what is outside it on every
 * map, keeps it out of parity and gap analysis, and never marks it not applicable, so widening
 * the focus brings it back. Shared things are in every focus. Tags that need a person (a matched
 * pair tagged apart, or a guess) are listed under it, each one click to confirm.
 */

/** Whether a capability on the map, or a capability of the new app found by name, is in focus. */
export function capInFocus(view: StudioView, capId: string): boolean {
  const cap = view.doc.domains.flatMap((d) => d.capabilities).find((c) => c.id === capId);
  return inFocus(cap?.scope, view.doc.focus);
}

export function namedInFocus(view: StudioView, name: string): boolean {
  if (!view.doc.focus) return true;
  const key = name.trim().toLowerCase();
  const cap = view.doc.domains
    .flatMap((d) => d.capabilities)
    .find((c) => c.name.trim().toLowerCase() === key);
  return inFocus(cap?.scope, view.doc.focus);
}

/** What fades a tile outside the focus. */
export const OUT_OF_FOCUS = "opacity-30 saturate-50";

export function FocusBar({ projectId, view }: { projectId: string; view: StudioView }) {
  const [checking, setChecking] = useState(false);
  const tagging = view.doc.scopeTagging?.status === "tagging";
  const focus = view.doc.focus;
  const features = view.legacy.inventory.flatMap((m) =>
    m.features.filter((f) => f.treatment !== "retire"),
  );
  const tagged = allScopes(view).some(Boolean);
  if (!tagging && !tagged && !focus) return null;
  const inside = features.filter((f) => inFocus(f.scope, focus)).length;
  const flagged = features.filter((f) => f.scope?.flag && !f.scope.confirmed);
  return (
    <div className="mx-5 mb-1 space-y-1.5" data-testid="studio-focus">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
        <FocusPicker projectId={projectId} view={view} />
        {focus?.proposed && <span>Suggested from your vision</span>}
        {focus && features.length > 0 && (
          <span className="tabular-nums">
            {inside} of {features.length} old features in focus, shared ones included. The rest are
            faint and count as no gap.
          </span>
        )}
        {tagging && (
          <span className="inline-flex items-center gap-1">
            <Loader2 className="size-3 animate-spin" />
            {view.doc.scopeTagging?.step ?? "Tagging what each app does"}
          </span>
        )}
        {flagged.length > 0 && (
          <Button
            size="xs"
            variant="outline"
            aria-expanded={checking}
            onClick={() => setChecking(!checking)}
          >
            {flagged.length} {flagged.length === 1 ? "tag" : "tags"} to check
          </Button>
        )}
      </div>
      {checking && flagged.length > 0 && (
        <ul
          className="divide-y divide-border/60 overflow-clip rounded-lg border border-border bg-card"
          data-testid="studio-scope-flags"
        >
          {flagged.map((f) => (
            <li
              key={f.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{f.name}</span>
                <span className="block text-2xs text-muted-foreground">
                  Tagged {scopeWords(f.scope)}. {f.scope?.flag}.
                </span>
              </span>
              <ScopeEditor
                projectId={projectId}
                view={view}
                target={{ featureId: f.id }}
                scope={f.scope}
                label={f.name}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FocusPicker({ projectId, view }: { projectId: string; view: StudioView }) {
  const focus = view.doc.focus;
  const choices = scopeChoices(allScopes(view));
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(focus?.label ?? "");
  const [products, setProducts] = useState<string[]>(focus?.products ?? []);
  const [journeys, setJourneys] = useState<string[]>(focus?.journeys ?? []);
  const set = useStudioAction(projectId, (c, id, next: StudioFocus | null) =>
    c.studio.setFocus(id, { focus: next }),
  );
  const toggle = (list: string[], name: string) =>
    list.includes(name) ? list.filter((x) => x !== name) : [...list, name];
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setLabel(focus?.label ?? "");
          setProducts(focus?.products ?? []);
          setJourneys(focus?.journeys ?? []);
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button size="xs" variant={focus ? "secondary" : "outline"}>
          <Crosshair />
          {focus ? `Focus: ${focus.label}` : "Set a focus"}
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3 p-3">
        <div className="space-y-1">
          <p className="text-xs font-medium">What the new app is for</p>
          <p className="text-2xs text-muted-foreground">
            What is outside it fades on the maps and isn't planned. Shared things stay in.
          </p>
        </div>
        <Input
          aria-label="Focus name"
          placeholder="Such as Home loan top-up"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="h-7 text-xs"
        />
        <Choices
          title="Products"
          items={choices.products}
          picked={products}
          onToggle={(n) => setProducts(toggle(products, n))}
        />
        <Choices
          title="Journeys (none ticked: all of them)"
          items={choices.journeys}
          picked={journeys}
          onToggle={(n) => setJourneys(toggle(journeys, n))}
        />
        <div className="flex items-center gap-2">
          <Button
            size="xs"
            disabled={set.isPending || !label.trim() || products.length === 0}
            onClick={() => {
              set.mutate({ label: label.trim(), products, journeys, proposed: false });
              setOpen(false);
            }}
          >
            Use this focus
          </Button>
          {focus && (
            <Button
              size="xs"
              variant="ghost"
              disabled={set.isPending}
              onClick={() => {
                set.mutate(null);
                setOpen(false);
              }}
            >
              Show everything
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Choices({
  title,
  items,
  picked,
  onToggle,
}: {
  title: string;
  items: { name: string; count: number }[];
  picked: string[];
  onToggle: (name: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <fieldset className="space-y-1">
      <legend className="text-2xs text-muted-foreground">{title}</legend>
      <div className="max-h-36 space-y-0.5 overflow-y-auto scroll-thin">
        {items.map((i) => (
          <label key={i.name} className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={picked.includes(i.name)}
              onChange={() => onToggle(i.name)}
            />
            <span className="min-w-0 flex-1 truncate">{i.name}</span>
            <span className="text-2xs text-muted-foreground tabular-nums">{i.count}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
