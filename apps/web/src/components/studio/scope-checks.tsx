import type {
  StudioFocus,
  StudioLegacyFeature,
  StudioScope,
  StudioView,
} from "@codefactory/contracts";
import { inFocus } from "@codefactory/contracts";
import { ArrowLeft, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStudioAction } from "@/lib/studio";
import { ScopeEditor, scopeWords } from "./scope-editor";
import { SearchResults, searchFeatures, settledFeatures } from "./scope-search";

/**
 * The tags worth a person's look: only those whose answer moves an old feature into the focus or
 * out of it. A tag that disagrees with its matched capability counts when the two land on
 * different sides of the focus; a guess counts when it is what puts the feature in. Everything else
 * keeps its tag quietly. They come in groups by reason, each settled in one tap, and a page at a
 * time inside a group.
 */

export type Choice = "in" | "out" | "shared";
type Tag = { product: string; journey: string; shared: boolean };

export interface ScopeCheck {
  f: StudioLegacyFeature;
  mine: StudioScope;
  /** The matched capability's tag, where it puts the feature on the other side of the focus. */
  theirs: { name: string; scope: StudioScope } | null;
}

export interface ScopeCheckGroup {
  key: string;
  title: string;
  items: ScopeCheck[];
}

export const PAGE = 30;
const tagOf = (s: StudioScope): Tag => ({
  product: s.product,
  journey: s.journey,
  shared: s.shared,
});

/** The tags to check, grouped by reason, largest group first; none without a focus. */
export function scopeChecks(view: StudioView): ScopeCheckGroup[] {
  const focus = view.doc.focus;
  if (!focus || focus.products.length === 0) return [];
  const caps = new Map(view.doc.domains.flatMap((d) => d.capabilities.map((c) => [c.id, c])));
  const groups = new Map<string, ScopeCheckGroup>();
  for (const m of view.legacy.inventory)
    for (const f of m.features) {
      const mine = f.scope;
      if (f.treatment === "retire" || !mine?.flag || mine.confirmed) continue;
      const cap = f.capabilityId ? caps.get(f.capabilityId) : undefined;
      const apart = cap?.scope && inFocus(mine, focus) !== inFocus(cap.scope, focus);
      let key: string;
      let title: string;
      let theirs: ScopeCheck["theirs"] = null;
      if (apart && cap?.scope) {
        theirs = { name: cap.name, scope: cap.scope };
        key = `apart:${scopeWords(mine)}|${scopeWords(cap.scope)}`;
        title = `Tagged ${scopeWords(mine)}, but matched to new-app capabilities tagged ${scopeWords(cap.scope)}`;
      } else if (mine.confidence === "low" && !mine.shared && inFocus(mine, focus)) {
        key = `guess:${scopeWords(mine)}`;
        // A product with no journey is in a focus of that product whatever its journey; say so.
        const productOnly = mine.product && !mine.journey && focus.journeys.length > 0;
        title = productOnly
          ? `A guess puts these in the focus: tagged ${mine.product} only, with no journey yet`
          : `A guess puts these in the focus: tagged ${scopeWords(mine)}`;
      } else continue;
      const g = groups.get(key) ?? { key, title, items: [] };
      g.items.push({ f, mine, theirs });
      groups.set(key, g);
    }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length);
}

/** The tag a choice gives: the side of the focus the person picked, from the tags at hand. */
export function tagFor(check: ScopeCheck, choice: Choice, focus: StudioFocus): Tag {
  if (choice === "shared") return { product: "", journey: "", shared: true };
  const sides = [check.mine, check.theirs?.scope].filter((s): s is StudioScope => Boolean(s));
  const want = choice === "in";
  const fits = sides.find((s) => inFocus(s, focus) === want);
  if (fits) return tagOf(fits);
  // Neither tag lands there: in takes the focus itself, out keeps the product and leaves the focus.
  if (want)
    return { product: focus.products[0] ?? "", journey: focus.journeys[0] ?? "", shared: false };
  return { product: check.mine.product || "Other", journey: "Other", shared: false };
}

/**
 * Set tags, with Undo: each tap shows for a few seconds what changed and puts the tags back as
 * they were when pressed.
 */
export function useSetTags(projectId: string) {
  const set = useStudioAction(projectId, (c, id, items: (Tag & { featureId: string })[]) =>
    c.studio.setScopes(id, { items }),
  );
  const restore = useStudioAction(
    projectId,
    (c, id, items: { featureId: string; scope: StudioScope | null }[]) =>
      c.studio.restoreScopes(id, { items }),
  );
  return {
    isPending: set.isPending || restore.isPending,
    /** Tag these features; `was` is each one's tag before, for Undo. */
    mutate: (
      items: (Tag & { featureId: string })[],
      was: { featureId: string; scope: StudioScope | null }[],
      what: string,
    ) =>
      set.mutate(items, {
        onSuccess: () =>
          toast(what, {
            duration: 8_000,
            action: { label: "Undo", onClick: () => restore.mutate(was) },
          }),
      }),
  };
}

const CHOICE_DONE: Record<Choice, string> = {
  in: "in focus",
  out: "out of focus",
  shared: "shared",
};

/** What a tap did, in a few words: "Card limit set to in focus", "12 features set to shared". */
export const tapped = (items: ScopeCheck[], c: Choice) =>
  `${items.length === 1 ? (items[0]?.f.name ?? "1 feature") : `${items.length.toLocaleString()} features`} set to ${CHOICE_DONE[c]}`;

/** Each feature's tag as it is, to put back on Undo. */
export const before = (items: ScopeCheck[]) =>
  items.map((i) => ({ featureId: i.f.id, scope: i.f.scope }));

/**
 * The tags to check, in place of the map: a header with a way back (Escape too), a search over
 * every old feature's name and summary that tags all matches at once, and the flagged tags in
 * groups by reason.
 */
export function TagsToCheck({
  projectId,
  view,
  onBack,
}: {
  projectId: string;
  view: StudioView;
  onBack: () => void;
}) {
  const groups = useMemo(() => scopeChecks(view), [view]);
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(typed), 200);
    return () => clearTimeout(t);
  }, [typed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Escape in a search with text clears it first; otherwise it goes back to the map.
      if (e.target instanceof HTMLInputElement && e.target.value) return;
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);
  const matches = useMemo(() => searchFeatures(view, query), [view, query]);
  const [settledOpen, setSettledOpen] = useState(false);
  const settled = useMemo(() => settledFeatures(view), [view]);
  const focus = view.doc.focus;
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="space-y-3 px-5 py-4" data-testid="studio-scope-flags">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium">Tags to check</h3>
        <span className="text-2xs text-muted-foreground tabular-nums">{count}</span>
        <Button size="xs" variant="outline" className="ml-auto" onClick={onBack}>
          <ArrowLeft />
          Back to the map
        </Button>
      </div>
      <p className="text-2xs text-muted-foreground">
        These tags decide whether a feature is in your focus. Pick the side each belongs on; the
        rest keep their tags. To tag many at once, search for them.
      </p>
      <Input
        aria-label="Search old features"
        placeholder="Search old features by name or description, such as top-up or valuation"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setTyped("");
        }}
        className="h-8 max-w-xl text-xs"
      />
      {settled.length > 0 && !query.trim() && (
        <button
          type="button"
          aria-expanded={settledOpen}
          onClick={() => setSettledOpen(!settledOpen)}
          className="text-2xs text-muted-foreground hover:text-foreground"
        >
          {settledOpen ? "Hide" : "Show"} the {settled.length.toLocaleString()} you settled, to
          change one back
        </button>
      )}
      {settledOpen && !query.trim() && focus && settled.length > 0 && (
        <SearchResults projectId={projectId} view={view} focus={focus} matches={settled} />
      )}
      {query.trim() && focus && (
        <SearchResults
          key={query}
          projectId={projectId}
          view={view}
          focus={focus}
          matches={matches}
        />
      )}
      {!query.trim() && focus && groups.length > 0 && (
        <ul className="divide-y divide-border/60 overflow-clip rounded-lg border border-border bg-card">
          {groups.map((g) => (
            <CheckGroup key={g.key} projectId={projectId} view={view} focus={focus} group={g} />
          ))}
        </ul>
      )}
      {!query.trim() && groups.length === 0 && (
        <p className="text-xs text-muted-foreground">Nothing left to check.</p>
      )}
    </div>
  );
}

export function Choices({
  busy,
  onPick,
  lead = "Keep:",
}: {
  busy: boolean;
  onPick: (c: Choice) => void;
  lead?: string;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {lead && <span className="text-2xs text-muted-foreground">{lead}</span>}
      <Button size="xs" variant="outline" disabled={busy} onClick={() => onPick("in")}>
        In focus
      </Button>
      <Button size="xs" variant="outline" disabled={busy} onClick={() => onPick("out")}>
        Out of focus
      </Button>
      <Button size="xs" variant="ghost" disabled={busy} onClick={() => onPick("shared")}>
        Shared
      </Button>
    </span>
  );
}

function CheckGroup({
  projectId,
  view,
  focus,
  group,
}: {
  projectId: string;
  view: StudioView;
  focus: StudioFocus;
  group: ScopeCheckGroup;
}) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const set = useSetTags(projectId);
  const pick = (items: ScopeCheck[], c: Choice) =>
    set.mutate(
      items.map((i) => ({ featureId: i.f.id, ...tagFor(i, c, focus) })),
      before(items),
      tapped(items, c),
    );
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <li className="text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <Arrow className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">{group.title}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{group.items.length}</span>
        </button>
        <Choices busy={set.isPending} onPick={(c) => pick(group.items, c)} />
      </div>
      {open && (
        <ul className="divide-y divide-border/40 border-t border-border/60 bg-muted/20">
          {group.items.slice(0, shown).map((i) => (
            <CheckRow
              key={i.f.id}
              projectId={projectId}
              view={view}
              check={i}
              busy={set.isPending}
              onPick={(c) => pick([i], c)}
            />
          ))}
          {group.items.length > shown && (
            <li>
              <button
                type="button"
                onClick={() => setShown(shown + PAGE)}
                className="w-full px-6 py-1.5 text-left text-2xs text-muted-foreground hover:text-foreground"
              >
                Show {Math.min(PAGE, group.items.length - shown)} more of{" "}
                {group.items.length - shown} left
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export function CheckRow({
  projectId,
  view,
  check,
  busy,
  onPick,
}: {
  projectId: string;
  view: StudioView;
  check: ScopeCheck;
  busy: boolean;
  onPick: (c: Choice) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-6 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate">{check.f.name}</span>
        <span className="block truncate text-2xs text-muted-foreground">
          Tagged {scopeWords(check.mine)}
          {check.theirs &&
            `; its match ${check.theirs.name} is tagged ${scopeWords(check.theirs.scope)}`}
        </span>
      </span>
      {editing ? (
        <ScopeEditor
          projectId={projectId}
          view={view}
          target={{ featureId: check.f.id }}
          scope={check.mine}
          label={check.f.name}
          onDone={() => setEditing(false)}
        />
      ) : (
        <>
          <Choices busy={busy} onPick={onPick} />
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-2xs text-muted-foreground hover:text-foreground"
          >
            Edit
          </button>
        </>
      )}
    </li>
  );
}
