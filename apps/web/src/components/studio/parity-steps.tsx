import { inFocus, type StudioView } from "@codefactory/contracts";
import { GitCompareArrows, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { StepMark } from "./step-mark";

/** The steps and questions of the Parity tab: matching, comparing, and placing what's unclear. */

export function Step({
  n,
  state,
  title,
  hint,
  value,
  action,
}: {
  n: number;
  state: "todo" | "now" | "done";
  title: string;
  hint: string;
  value?: string;
  action?: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 border-b border-border/60 px-4 py-3 last:border-b-0">
      <StepMark n={n} state={state} />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex items-baseline gap-2 text-xs">
          <span className="font-medium">{title}</span>
          {value && <span className="text-2xs text-muted-foreground tabular-nums">{value}</span>}
        </p>
        <p className="text-2xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  );
}

export function CompareButton({
  projectId,
  busy,
  ready,
  again,
}: {
  projectId: string;
  busy: boolean;
  ready: boolean;
  again: boolean;
}) {
  const run = useStudioCommand(projectId, (c, id) => c.studio.runParity(id));
  return (
    <Button
      size="sm"
      variant={again ? "outline" : "default"}
      disabled={busy || !ready || run.isPending}
      onClick={run.mutate}
      title={ready ? undefined : "Read both apps and let them be matched first"}
    >
      {busy ? <Loader2 className="animate-spin" /> : <GitCompareArrows />}
      {busy ? "Comparing…" : again ? "Compare again" : "Compare with the new app"}
    </Button>
  );
}

/**
 * What matching couldn't settle: each old feature with the agents' best guess already picked, so
 * most rows are one click to confirm. Change the pick, or Retire what the new app won't carry.
 * "Not in the new app yet" confirmed makes it work to carry over.
 */
/** How many placing questions show at a time: each row is a decision, not a wall of them. */
const PAGE = 20;

export function Unmatched({ projectId, view }: { projectId: string; view: StudioView }) {
  const caps = view.doc.domains.flatMap((d) =>
    d.capabilities.map((c) => ({ id: c.id, label: `${d.name} › ${c.name}` })),
  );
  const onMap = new Set(caps.map((c) => c.id));
  const loose = view.legacy.inventory.flatMap((m) =>
    m.features
      .filter((f) => f.treatment === null && !(f.capabilityId && onMap.has(f.capabilityId)))
      // What is outside the project's focus waits until the focus takes it in.
      .filter((f) => inFocus(f.scope, view.doc.focus))
      .map((f) => ({ m, f })),
  );
  const set = useStudioAction(
    projectId,
    (
      c,
      id,
      req: { featureId: string; capabilityId?: string | null; treatment?: "retire" | "carry" },
    ) =>
      c.studio.updateLegacyFeature(id, req.featureId, {
        ...(req.capabilityId !== undefined ? { capabilityId: req.capabilityId } : {}),
        ...(req.treatment ? { treatment: req.treatment } : {}),
      }),
  );
  const [shown, setShown] = useState(PAGE);
  if (loose.length === 0) return null;
  const label = new Map(caps.map((c) => [c.id, c.label]));
  return (
    <section
      className="overflow-clip rounded-lg border border-border bg-card"
      data-testid="studio-legacy-unclear"
    >
      <div className="flex min-h-9 items-center gap-2 border-b border-border bg-muted/70 px-4 py-1.5">
        <span className="size-2 shrink-0 rounded-full bg-primary" />
        <span className="text-xs font-semibold">
          {loose.length} old {loose.length === 1 ? "feature needs" : "features need"} a home
        </span>
        <span className="min-w-0 truncate text-2xs text-muted-foreground">
          Matching couldn't place {loose.length === 1 ? "it" : "these"} for sure. The best guess is
          picked: confirm it, pick another capability, or mark it not applicable.
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {loose.slice(0, shown).map(({ m, f }) => (
          <UnclearRow
            key={f.id}
            name={f.name}
            module={m.module}
            guess={
              f.suggestedCapabilityId && onMap.has(f.suggestedCapabilityId)
                ? f.suggestedCapabilityId
                : ""
            }
            guessLabel={f.suggestedCapabilityId ? label.get(f.suggestedCapabilityId) : undefined}
            caps={caps}
            busy={set.isPending}
            onConfirm={(capabilityId) =>
              set.mutate(
                capabilityId
                  ? { featureId: f.id, capabilityId }
                  : { featureId: f.id, treatment: "carry" },
              )
            }
            onRetire={() => set.mutate({ featureId: f.id, treatment: "retire" })}
          />
        ))}
      </ul>
      {loose.length > shown && (
        <button
          type="button"
          onClick={() => setShown(shown + PAGE)}
          className="w-full border-t border-border px-4 py-2 text-left text-2xs text-muted-foreground hover:bg-muted/40 hover:text-foreground"
        >
          Show {Math.min(PAGE, loose.length - shown)} more of {loose.length - shown} left
        </button>
      )}
    </section>
  );
}

function UnclearRow({
  name,
  module,
  guess,
  guessLabel,
  caps,
  busy,
  onConfirm,
  onRetire,
}: {
  name: string;
  module: string;
  guess: string;
  guessLabel?: string;
  caps: { id: string; label: string }[];
  busy: boolean;
  onConfirm: (capabilityId: string | null) => void;
  onRetire: () => void;
}) {
  const [pick, setPick] = useState(guess);
  // The full list of capabilities is drawn only once the menu is opened: a long list of questions
  // with a full menu each is tens of thousands of elements, enough to freeze the page.
  const [open, setOpen] = useState(false);
  return (
    <li
      className="flex min-h-10 items-center gap-3 px-4 py-1.5 text-xs"
      data-testid="studio-legacy-unclear-row"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p className="truncate text-2xs text-muted-foreground">
          {module} · best guess: {guessLabel ?? "not in the new app yet"}
        </p>
      </div>
      <select
        aria-label={`Capability for ${name}`}
        className="h-7 max-w-64 rounded-md border border-input bg-background px-2 text-xs"
        value={pick}
        disabled={busy}
        onChange={(e) => setPick(e.target.value)}
        onFocus={() => setOpen(true)}
        onPointerDown={() => setOpen(true)}
      >
        <option value="">Not in the new app yet</option>
        {(open ? caps : caps.filter((c) => c.id === pick)).map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <Button size="xs" variant="outline" disabled={busy} onClick={() => onConfirm(pick || null)}>
        Confirm
      </Button>
      <Button
        size="xs"
        variant="ghost"
        className="text-muted-foreground"
        disabled={busy}
        onClick={onRetire}
        title="Left behind on purpose: the new app won't carry it over, and its rules never become work"
      >
        Not applicable
      </Button>
    </li>
  );
}
