import {
  type ProviderFailoverStatus,
  STUDIO_DIAL_DEFAULTS,
  STUDIO_JOB_CALLS,
  STUDIO_JOB_LANES,
  STUDIO_JOB_PROVIDERS,
  type StudioDialJob,
  type StudioJobDial,
  type StudioView,
} from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { Gauge, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/**
 * A long job's widget: how many of its pieces run side by side, and which agent providers its
 * calls go to, each with how many at once and its health from the failover checks. One widget
 * per job, labelled with it, so a change drives that job alone; a running job follows it at once.
 * Models are never chosen here: they come from Settings.
 */

/** What each job's widget is called, and what its pieces are. */
export const JOB_LOOK: Record<StudioDialJob, { title: string; pieces: string }> = {
  compare: { title: "Comparing the old app with the new one", pieces: "Capabilities at once" },
  readNew: { title: "Reading the new app's code", pieces: "Parts of the code at once" },
  readOld: { title: "Reading the old app's code", pieces: "Parts of the code at once" },
  plan: { title: "Plan: breaking down capabilities", pieces: "Capabilities at once" },
};

type Provider = (typeof STUDIO_JOB_PROVIDERS)[number];
const NAMES: Record<Provider, string> = {
  claude: "Claude (model gateway)",
  copilot: "GitHub Copilot",
};
const WHY: Record<string, string> = {
  limit: "Out of budget",
  key: "Key rejected",
  signin: "Sign-in failed",
  unreachable: "Not answering",
};
const SPREAD = { claude: { on: true, calls: 3 }, copilot: { on: true, calls: 3 } };

export function JobDial({
  projectId,
  view,
  job,
  compact,
}: {
  projectId: string;
  view: StudioView;
  job: StudioDialJob;
  /** Without its title, inside a panel that already names the job. */
  compact?: boolean;
}) {
  const dial: StudioJobDial = view.doc.dials?.[job] ?? STUDIO_DIAL_DEFAULTS[job];
  const set = useStudioAction<StudioJobDial>(projectId, (c, id, next) =>
    c.studio.setJobDial(id, job, next),
  );
  const client = useClient();
  // The failover heartbeat: which provider is kept off now, why, and when it is checked again.
  const health = useQuery({
    queryKey: ["provider-failover", "studio-dial"],
    queryFn: () => client.providerFailover(),
    refetchInterval: 30_000,
  });
  const busy = set.isPending;
  const turn = (next: Partial<StudioJobDial>) => set.mutate({ ...dial, ...next });
  const providers = dial.providers;
  const onCount = providers ? STUDIO_JOB_PROVIDERS.filter((p) => providers[p].on).length : 0;
  const provider = (p: Provider, change: Partial<{ on: boolean; calls: number }>) =>
    providers && turn({ providers: { ...providers, [p]: { ...providers[p], ...change } } });
  return (
    <section
      className="space-y-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs shadow-xs"
      data-testid={`studio-dial-${job}`}
      aria-label={`${JOB_LOOK[job].title}: how much runs at once`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Gauge className="size-3.5 text-primary" aria-hidden="true" />
        {!compact && <span className="font-medium">{JOB_LOOK[job].title}</span>}
        <Stepper
          label={JOB_LOOK[job].pieces}
          value={dial.lanes}
          range={STUDIO_JOB_LANES}
          busy={busy}
          onChange={(lanes) => turn({ lanes })}
        />
        <label className="ml-auto flex items-center gap-1.5 text-2xs text-muted-foreground">
          <input
            type="checkbox"
            checked={providers !== null}
            disabled={busy}
            onChange={(e) => turn({ providers: e.target.checked ? SPREAD : null })}
          />
          Spread calls over providers
        </label>
      </div>
      {providers ? (
        <ul className="grid gap-1 sm:grid-cols-2">
          {STUDIO_JOB_PROVIDERS.map((p) => (
            <li
              key={p}
              className={cn(
                "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border px-2 py-1",
                !providers[p].on && "opacity-60",
              )}
            >
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={providers[p].on}
                  // A job needs at least one provider.
                  disabled={busy || (providers[p].on && onCount === 1)}
                  onChange={(e) => provider(p, { on: e.target.checked })}
                />
                <span className="font-medium">{NAMES[p]}</span>
              </label>
              <Health provider={p} status={health.data} />
              {providers[p].on && (
                <Stepper
                  label="calls at once"
                  value={providers[p].calls}
                  range={STUDIO_JOB_CALLS}
                  busy={busy}
                  onChange={(calls) => provider(p, { calls })}
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-2xs text-muted-foreground">
          Calls go where Settings sends them, as before.{" "}
          <Health provider="claude" status={health.data} label="Claude" />{" "}
          <Health provider="copilot" status={health.data} label="Copilot" />
        </p>
      )}
    </section>
  );
}

/** A provider's light: green when the failover checks find it working, red with why when not. */
function Health({
  provider,
  status,
  label,
}: {
  provider: Provider;
  status?: ProviderFailoverStatus;
  /** The provider's short name, where the row doesn't already show it. */
  label?: string;
}) {
  if (!status) return null;
  const down = status.down.find((d) => d.provider === provider);
  const title = !status.enabled
    ? "Health checks are off: turn on switching provider automatically in Settings"
    : down
      ? `${WHY[down.reason] ?? "Down"}: its calls go to the other provider. Checked again ${new Date(down.nextCheckAt).toLocaleString()}`
      : "Working";
  return (
    <span
      className="inline-flex items-center gap-1 text-2xs text-muted-foreground"
      title={title}
      data-testid={`studio-health-${provider}`}
    >
      <span
        className={cn(
          "size-2 rounded-full",
          !status.enabled ? "bg-muted-foreground/40" : down ? "bg-status-failed" : "bg-status-done",
        )}
      />
      {label && `${label} `}
      {!status.enabled ? "checks off" : down ? (WHY[down.reason] ?? "down") : "healthy"}
    </span>
  );
}

function Stepper({
  label,
  value,
  range,
  busy,
  onChange,
}: {
  label: string;
  value: number;
  range: { min: number; max: number };
  busy: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <span className="flex items-center gap-1 text-2xs text-muted-foreground">
      {label}
      <Button
        size="icon"
        variant="outline"
        className="size-5"
        aria-label={`Fewer: ${label}`}
        disabled={busy || value <= range.min}
        onClick={() => onChange(value - 1)}
      >
        <Minus className="size-3" />
      </Button>
      <span
        className="w-5 text-center font-semibold text-foreground tabular-nums"
        aria-live="polite"
      >
        {value}
      </span>
      <Button
        size="icon"
        variant="outline"
        className="size-5"
        aria-label={`More: ${label}`}
        disabled={busy || value >= range.max}
        onClick={() => onChange(value + 1)}
      >
        <Plus className="size-3" />
      </Button>
    </span>
  );
}
