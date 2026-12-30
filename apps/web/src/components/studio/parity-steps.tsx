import { GitCompareArrows, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioCommand } from "@/lib/studio";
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
  left = 0,
}: {
  projectId: string;
  busy: boolean;
  ready: boolean;
  again: boolean;
  /** Capabilities not compared yet after a compare that stopped. */
  left?: number;
}) {
  const run = useStudioCommand(projectId, (c, id) => c.studio.runParity(id));
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy || !ready || run.isPending}
      onClick={run.mutate}
      title={ready ? undefined : "Read both apps and let them be matched first"}
    >
      {busy ? <Loader2 className="animate-spin" /> : <GitCompareArrows />}
      {busy
        ? "Comparing…"
        : again && left > 0
          ? `Continue comparing (${left.toLocaleString()} left)`
          : again
            ? "Compare again"
            : "Compare with the new app"}
    </Button>
  );
}

/**
 * What matching couldn't settle: each old feature with the agents' best guess already picked, so
 * most rows are one click to confirm. Change the pick, or Retire what the new app won't carry.
 * "Not in the new app yet" confirmed makes it work to carry over.
 */
export function UnclearRow({
  name,
  module,
  guess,
  guessLabel,
  caps,
  busy,
  onConfirm,
  onRetire,
  picked,
  onPick,
  evidence,
}: {
  name: string;
  module: string;
  guess: string;
  guessLabel?: string;
  caps: { id: string; label: string }[];
  busy: boolean;
  onConfirm: (capabilityId: string | null) => void;
  onRetire: () => void;
  /** What the agents' home check found: the new app's files, or what it looked at. */
  evidence?: string;
  /** Ticked for a bulk action. */
  picked?: boolean;
  onPick?: (on: boolean) => void;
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
      {onPick && (
        <input
          type="checkbox"
          aria-label={`Pick ${name}`}
          checked={Boolean(picked)}
          onChange={(e) => onPick(e.target.checked)}
          className="shrink-0"
        />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name}</p>
        <p className="truncate text-2xs text-muted-foreground" title={evidence}>
          {module} · best guess: {guessLabel ?? "not in the new app yet"}
          {evidence ? ` · ${evidence}` : ""}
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
