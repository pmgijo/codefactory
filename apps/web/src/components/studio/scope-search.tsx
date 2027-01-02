import type { StudioFocus, StudioScope, StudioView } from "@codefactory/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  before,
  CheckRow,
  type Choice,
  Choices,
  PAGE,
  type ScopeCheck,
  tagFor,
  tapped,
  useSetTags,
} from "./scope-checks";

/**
 * Searching the old app's features by name and description, to tag every match at once: the
 * count first, then one confirm before anything is written.
 */

/** Old features whose tag the person settled, newest list order kept: to find one and change it back. */
export function settledFeatures(view: StudioView): ScopeCheck[] {
  const caps = new Map(view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  return view.legacy.inventory.flatMap((m) =>
    m.features
      .filter((f) => f.treatment !== "retire" && f.scope?.confirmed)
      .map((f) => {
        const cap = f.capabilityId ? caps.get(f.capabilityId) : undefined;
        return {
          f,
          mine: f.scope as StudioScope,
          theirs: cap?.scope ? { name: cap.name, scope: cap.scope } : null,
        };
      }),
  );
}

/** Old features whose name or summary holds every word typed, with their match's tag. */
export function searchFeatures(view: StudioView, query: string): ScopeCheck[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const caps = new Map(view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  const untagged: StudioScope = {
    product: "",
    journey: "",
    shared: false,
    confidence: "medium",
    confirmed: false,
    flag: null,
  };
  return view.legacy.inventory.flatMap((m) =>
    m.features
      .filter((f) => {
        if (f.treatment === "retire") return false;
        const text = `${f.name} ${f.summary}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .map((f) => {
        const cap = f.capabilityId ? caps.get(f.capabilityId) : undefined;
        return {
          f,
          mine: f.scope ?? untagged,
          theirs: cap?.scope ? { name: cap.name, scope: cap.scope } : null,
        };
      }),
  );
}

const CHOICE_WORDS: Record<Choice, string> = {
  in: "in focus",
  out: "out of focus",
  shared: "as shared by every product",
};

export function SearchResults({
  projectId,
  view,
  focus,
  matches,
}: {
  projectId: string;
  view: StudioView;
  focus: StudioFocus;
  matches: ScopeCheck[];
}) {
  const set = useSetTags(projectId);
  const [asking, setAsking] = useState<Choice | null>(null);
  const [shown, setShown] = useState(PAGE);
  const pick = (items: ScopeCheck[], c: Choice) =>
    set.mutate(
      items.map((i) => ({ featureId: i.f.id, ...tagFor(i, c, focus) })),
      before(items),
      tapped(items, c),
    );
  if (matches.length === 0)
    return <p className="text-xs text-muted-foreground">No old feature matches that.</p>;
  const n = matches.length.toLocaleString();
  return (
    <div className="overflow-clip rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs">
        {asking ? (
          <>
            <span className="min-w-0 flex-1">
              Tag all {n} matching features {CHOICE_WORDS[asking]}?
            </span>
            <Button
              size="xs"
              disabled={set.isPending}
              onClick={() => {
                pick(matches, asking);
                setAsking(null);
              }}
            >
              Tag {n}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 tabular-nums">
              {n} {matches.length === 1 ? "feature matches" : "features match"}
            </span>
            <Choices busy={set.isPending} onPick={setAsking} lead="Tag all:" />
          </>
        )}
      </div>
      <ul className="divide-y divide-border/40 border-t border-border/60 bg-muted/20">
        {matches.slice(0, shown).map((i) => (
          <CheckRow
            key={i.f.id}
            projectId={projectId}
            view={view}
            check={i}
            busy={set.isPending}
            onPick={(c) => pick([i], c)}
          />
        ))}
        {matches.length > shown && (
          <li>
            <button
              type="button"
              onClick={() => setShown(shown + PAGE)}
              className="w-full px-6 py-1.5 text-left text-2xs text-muted-foreground hover:text-foreground"
            >
              Show {Math.min(PAGE, matches.length - shown)} more of {matches.length - shown} left
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
