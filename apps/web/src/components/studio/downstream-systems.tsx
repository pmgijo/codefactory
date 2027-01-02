import type { StudioSystemState, StudioView } from "@codefactory/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { systemsCalled } from "./area-rows";
import { kindOf, SYSTEM_KINDS } from "./system-groups";

/**
 * The other systems the old app calls, by kind (authentication, web services, …). For each, the
 * person says what becomes of it: the new app must make exactly today's calls, the system is
 * being changed too, or the new app won't call it at all. A whole kind, the ticked ones or one
 * system can be set at once, and one Undo takes a change back.
 */

type System = ReturnType<typeof systemsCalled>[number];

const STATES: { key: StudioSystemState; label: string }[] = [
  { key: "same", label: "Must match today's calls" },
  { key: "changed", label: "Being changed too" },
  { key: "dropped", label: "No longer called" },
];
const LABEL = Object.fromEntries(STATES.map((s) => [s.key, s.label])) as Record<
  StudioSystemState,
  string
>;

function StateSelect({
  value,
  label,
  disabled,
  onPick,
}: {
  value: StudioSystemState | "";
  label: string;
  disabled: boolean;
  onPick: (s: StudioSystemState) => void;
}) {
  return (
    <select
      aria-label={label}
      className="h-7 rounded-md border border-input bg-background px-2 text-xs"
      value={value}
      disabled={disabled}
      onChange={(e) => e.target.value && onPick(e.target.value as StudioSystemState)}
    >
      {value === "" && <option value="">Set all to…</option>}
      {STATES.map((s) => (
        <option key={s.key} value={s.key}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

export function DownstreamSystems({ projectId, view }: { projectId: string; view: StudioView }) {
  const set = useStudioAction(
    projectId,
    (c, id, items: { system: string; state: StudioSystemState | "unset" }[]) =>
      c.studio.setSystems(id, { items }),
  );
  const systems = useMemo(() => systemsCalled(view), [view]);
  const stillCalled = useMemo(
    () => new Map((view.doc.droppedCalled ?? []).map((d) => [d.system.toLowerCase(), d.at])),
    [view.doc.droppedCalled],
  );
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const words = query.trim().toLowerCase();
  const shown = words
    ? systems.filter((s) => `${s.name} ${s.calls.join(" ")}`.toLowerCase().includes(words))
    : systems;
  const kinds = useMemo(() => {
    const by = new Map<string, System[]>();
    for (const s of shown) {
      const k = kindOf(s.name, s.calls);
      by.set(k, [...(by.get(k) ?? []), s]);
    }
    // Within a kind, what still needs a choice comes first; what's decided sinks, faded.
    const order = (list: System[]) =>
      [...list].sort(
        (a, b) => Number(a.decided) - Number(b.decided) || a.name.localeCompare(b.name),
      );
    const kinds = SYSTEM_KINDS.flatMap((k) =>
      by.get(k) ? [{ kind: k, list: order(by.get(k) ?? []) }] : [],
    );
    // A kind with every system decided moves below the rest.
    return kinds.sort(
      (a, b) => Number(a.list.every((s) => s.decided)) - Number(b.list.every((s) => s.decided)),
    );
  }, [shown]);
  if (systems.length === 0) return null;
  const apply = (list: System[], state: StudioSystemState) => {
    const todo = list.filter((s) => s.state !== state || !s.decided);
    if (todo.length === 0) return;
    const was = todo.map((s) => ({
      system: s.name,
      state: s.decided ? s.state : ("unset" as const),
    }));
    set.mutate(
      todo.map((s) => ({ system: s.name, state })),
      {
        onSuccess: () =>
          toast(
            `${todo.length === 1 ? (todo[0]?.name ?? "1 system") : `${todo.length} systems`}: ${LABEL[state]}`,
            { duration: 10_000, action: { label: "Undo", onClick: () => set.mutate(was) } },
          ),
      },
    );
  };
  const pick = (names: string[], on: boolean) =>
    setPicked((was) => {
      const next = new Set(was);
      for (const n of names) on ? next.add(n) : next.delete(n);
      return next;
    });
  const chosen = systems.filter((s) => picked.has(s.name));
  const shownNames = shown.map((s) => s.name);
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      data-testid="studio-systems"
    >
      <div className="space-y-1.5 border-b border-border bg-muted/70 px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="shrink-0 text-xs font-semibold">
            Systems it calls ({systems.length.toLocaleString()})
          </span>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search systems or calls"
            aria-label="Search systems"
            className="ml-auto h-7 w-56 text-xs"
          />
        </div>
        <p className="text-2xs text-muted-foreground">
          <b className="font-medium text-foreground">Must match today's calls</b>: the new app has
          to send it exactly what it gets today.{" "}
          <b className="font-medium text-foreground">Being changed too</b>: it is rebuilt as well,
          so differences aren't flagged.{" "}
          <b className="font-medium text-foreground">No longer called</b>: the new app drops it, so
          missing calls to it aren't flagged. Applies from the next comparison.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-1.5 text-xs">
        <input
          type="checkbox"
          aria-label="Pick every system shown"
          checked={shownNames.length > 0 && shownNames.every((n) => picked.has(n))}
          onChange={(e) => pick(shownNames, e.target.checked)}
        />
        <span className="text-muted-foreground">
          {chosen.length > 0
            ? `${chosen.length} ticked`
            : words
              ? `${shown.length} match`
              : "Tick systems to set many at once"}
        </span>
        {chosen.length > 0 && (
          <>
            <StateSelect
              value=""
              label="Set the ticked systems to"
              disabled={set.isPending}
              onPick={(s) => {
                apply(chosen, s);
                setPicked(new Set());
              }}
            />
            <button
              type="button"
              onClick={() => setPicked(new Set())}
              className="text-2xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </button>
          </>
        )}
      </div>
      {kinds.length === 0 ? (
        <p className="px-4 py-4 text-xs text-muted-foreground">Nothing matches that search.</p>
      ) : (
        <ul className="divide-y divide-border">
          {kinds.map((k) => (
            <Kind
              key={k.kind}
              kind={k.kind}
              list={k.list}
              open={Boolean(words) || kinds.length === 1}
              busy={set.isPending}
              picked={picked}
              onPick={pick}
              onSet={apply}
              stillCalled={stillCalled}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Kind({
  kind,
  list,
  open: openAtFirst,
  busy,
  picked,
  onPick,
  onSet,
  stillCalled,
}: {
  kind: string;
  list: System[];
  open: boolean;
  busy: boolean;
  picked: Set<string>;
  onPick: (names: string[], on: boolean) => void;
  onSet: (list: System[], state: StudioSystemState) => void;
  stillCalled: Map<string, string[]>;
}) {
  const [open, setOpen] = useState(false);
  const Arrow = open || openAtFirst ? ChevronDown : ChevronRight;
  const names = list.map((s) => s.name);
  const undecided = list.filter((x) => !x.decided).length;
  const counts = [
    undecided > 0 ? `${undecided} to decide` : "all decided",
    ...STATES.map((s) => [s, list.filter((x) => x.decided && x.state === s.key).length] as const)
      .filter(([, n]) => n > 0)
      .map(([s, n]) => `${n} ${s.label.toLowerCase()}`),
  ].join(" · ");
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-muted/25 px-4 py-1.5 text-xs">
        <input
          type="checkbox"
          aria-label={`Pick all ${kind}`}
          checked={names.every((n) => picked.has(n))}
          onChange={(e) => onPick(names, e.target.checked)}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <Arrow className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="font-medium">{kind}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{list.length}</span>
          <span className="min-w-0 truncate text-2xs text-muted-foreground">{counts}</span>
        </button>
        <StateSelect
          value=""
          label={`Set all ${kind} to`}
          disabled={busy}
          onPick={(s) => onSet(list, s)}
        />
      </div>
      {(open || openAtFirst) && (
        <ul className="divide-y divide-border/60">
          {list.map((s) => (
            <li
              key={s.name}
              className={cn(
                "flex min-h-10 items-center gap-3 px-4 py-1.5 text-xs",
                s.decided && "bg-muted/30 opacity-60 hover:opacity-100",
              )}
            >
              <input
                type="checkbox"
                aria-label={`Pick ${s.name}`}
                checked={picked.has(s.name)}
                onChange={(e) => onPick([s.name], e.target.checked)}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{s.name}</p>
                <p
                  className="truncate font-mono text-3xs text-muted-foreground"
                  title={s.calls.join("\n")}
                >
                  {s.calls.join(" · ")}
                </p>
                {s.state === "dropped" && stillCalled.get(s.name.toLowerCase()) && (
                  <p
                    className="truncate text-2xs text-status-failed"
                    title={stillCalled.get(s.name.toLowerCase())?.join("\n")}
                  >
                    The new app still seems to call it:{" "}
                    {stillCalled.get(s.name.toLowerCase())?.join(", ")}
                  </p>
                )}
              </div>
              <StateSelect
                value={s.state}
                label={`What becomes of ${s.name}?`}
                disabled={busy}
                onPick={(state) => onSet([s], state)}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
