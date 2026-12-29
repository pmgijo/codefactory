import type { StudioScope, StudioView } from "@codefactory/contracts";
import { scopeChoices } from "@codefactory/contracts";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";

/**
 * What an old feature or a capability serves (product and journey, or shared by all), and the
 * person's say on it: a short line with Change, which opens two menus and a Shared box. The menus
 * offer the names already tagged in the project, plus whatever the person types.
 */

export type ScopeTarget = { featureId: string } | { capabilityId: string };

export function scopeWords(s: StudioScope | null | undefined): string {
  if (!s) return "Not tagged yet";
  if (s.shared) return "Shared by every product";
  return [s.product, s.journey].filter(Boolean).join(" · ") || "Not told";
}

/** Every tag in the project: the old app's features and the map's capabilities. */
export function allScopes(view: StudioView): (StudioScope | null)[] {
  return [
    ...view.legacy.inventory.flatMap((m) => m.features.map((f) => f.scope)),
    ...view.doc.domains.flatMap((d) => d.capabilities.map((c) => c.scope)),
  ];
}

export function useSetScope(projectId: string) {
  return useStudioAction(
    projectId,
    (c, id, req: ScopeTarget & { product: string; journey: string; shared: boolean }) =>
      c.studio.setScope(id, req),
  );
}

export function ScopeEditor({
  projectId,
  view,
  target,
  scope,
  label,
  onDone,
}: {
  projectId: string;
  view: StudioView;
  target: ScopeTarget;
  scope: StudioScope | null;
  label: string;
  onDone?: () => void;
}) {
  const set = useSetScope(projectId);
  const choices = scopeChoices(allScopes(view));
  const [product, setProduct] = useState(scope?.product ?? "");
  const [journey, setJourney] = useState(scope?.journey ?? "");
  const [shared, setShared] = useState(scope?.shared ?? false);
  const field = "h-6 rounded-md border border-input bg-background px-1.5 text-2xs";
  return (
    <form
      className="flex flex-wrap items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        set.mutate({ ...target, product: product.trim(), journey: journey.trim(), shared });
        onDone?.();
      }}
    >
      <input
        aria-label={`Product of ${label}`}
        list="studio-products"
        placeholder="Product"
        value={product}
        disabled={shared}
        onChange={(e) => setProduct(e.target.value)}
        className={`${field} w-32`}
      />
      <input
        aria-label={`Journey of ${label}`}
        list="studio-journeys"
        placeholder="Journey"
        value={journey}
        disabled={shared}
        onChange={(e) => setJourney(e.target.value)}
        className={`${field} w-28`}
      />
      <datalist id="studio-products">
        {choices.products.map((p) => (
          <option key={p.name} value={p.name} />
        ))}
      </datalist>
      <datalist id="studio-journeys">
        {choices.journeys.map((j) => (
          <option key={j.name} value={j.name} />
        ))}
      </datalist>
      <label className="flex items-center gap-1 text-2xs text-muted-foreground">
        <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
        Shared
      </label>
      <Button size="xs" type="submit" disabled={set.isPending}>
        Confirm
      </Button>
    </form>
  );
}

/** The tag as a line, with Change to settle it. */
export function ScopeLine({
  projectId,
  view,
  target,
  scope,
  label,
}: {
  projectId: string;
  view: StudioView;
  target: ScopeTarget;
  scope: StudioScope | null;
  label: string;
}) {
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <ScopeEditor
        projectId={projectId}
        view={view}
        target={target}
        scope={scope}
        label={label}
        onDone={() => setEditing(false)}
      />
    );
  return (
    <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
      <span>
        Serves: <span className="text-foreground/90">{scopeWords(scope)}</span>
        {scope && !scope.confirmed && scope.confidence === "low" && " (a guess)"}
      </span>
      <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
        <Pencil /> Change
      </Button>
    </span>
  );
}
