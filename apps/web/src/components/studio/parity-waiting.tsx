import type { StudioCapability, StudioView } from "@codefactory/contracts";
import { Check, Loader2 } from "lucide-react";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { CompareButton } from "./parity-steps";
import type { readiness } from "./parity-tab";
import { time } from "./source-rows";
import { Treemap } from "./treemap";

/**
 * Parity before it can show: on the left the three steps it waits on, each with its live count,
 * and on the right the new app's capabilities filling in as old features are matched to them,
 * grey until compared, with what Compare will do.
 */

type Row = { cap: StudioCapability; matched: number };

export function Waiting({
  projectId,
  view,
  ready,
}: {
  projectId: string;
  view: StudioView;
  ready: ReturnType<typeof readiness>;
}) {
  const match = view.doc.legacyMatch;
  const matching = match?.status === "matching";
  const inv = view.legacy.inventory;
  const features = inv.reduce((n, m) => n + m.features.length, 0);
  const byCap = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of inv)
      for (const f of m.features)
        if (f.capabilityId) n.set(f.capabilityId, (n.get(f.capabilityId) ?? 0) + 1);
    return n;
  }, [inv]);
  const matched = [...byCap.values()].reduce((a, b) => a + b, 0);
  const groups = useMemo(
    () =>
      view.doc.domains
        .map((d) => ({
          key: d.id,
          label: d.name,
          meta: `${d.capabilities.length}`,
          items: d.capabilities.map((cap): Row => ({ cap, matched: byCap.get(cap.id) ?? 0 })),
        }))
        .filter((g) => g.items.length > 0),
    [view.doc.domains, byCap],
  );
  const n = (k: number) => k.toLocaleString();
  const lines = [
    {
      done: ready.newRead,
      text: "New app read",
      note: ready.newRead
        ? `${n(view.doc.domains.reduce((k, d) => k + d.capabilities.length, 0))} capabilities`
        : "Read it on the New app tab.",
    },
    {
      done: ready.oldRead,
      text: "Old app read",
      note: ready.oldRead ? `${n(features)} features` : "Read it on the Old app tab.",
    },
    {
      done: ready.matched,
      now: matching,
      text: "Old features matched to new capabilities",
      note: matching
        ? `${match?.step ?? "Matching now"}${match?.at ? ` · last update ${time(match.at)}` : ""}`
        : match?.status === "failed"
          ? `Matching stopped: ${match.error ?? "read either app again to retry"}.`
          : ready.matched
            ? `${n(matched)} matched`
            : "Starts by itself once both apps are read.",
    },
  ];
  return (
    <div
      className="grid gap-6 px-5 py-4 lg:grid-cols-[18rem_1fr]"
      data-testid="studio-parity-waiting"
    >
      <div className="space-y-3">
        <h3 className="text-sm font-medium">
          Gap analysis shows once both apps are read and matched
        </h3>
        <ul className="space-y-2.5">
          {lines.map((l) => (
            <li key={l.text} className="flex items-start gap-2 text-xs">
              {l.done ? (
                <Check className="mt-0.5 size-3.5 shrink-0 text-status-done" />
              ) : l.now ? (
                <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" />
              ) : (
                <span className="mt-0.5 size-3.5 shrink-0 rounded-full border border-muted-foreground/50" />
              )}
              <span className="min-w-0">
                <span className={cn(l.done ? "text-muted-foreground" : "text-foreground/90")}>
                  {l.text}
                </span>
                {l.note && (
                  <span className="block text-2xs text-muted-foreground tabular-nums">
                    {l.note}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
        <div className="space-y-1.5 border-t border-border pt-3">
          <CompareButton projectId={projectId} busy={false} ready={false} again={false} />
          <p className="text-2xs text-muted-foreground">
            Once matching is done, Compare checks each capability against the old features matched
            to it, rule by rule, and colours the map by how the new app compares.
          </p>
        </div>
      </div>
      <div className="min-w-0 space-y-1.5">
        <p className="text-2xs text-muted-foreground">
          The new app's capabilities by area. Tile size is the old features matched to it so far;
          grey until compared.
        </p>
        {groups.length > 0 ? (
          <Treemap<Row>
            label="Old features matched so far, by capability"
            testId="studio-parity-preview"
            groups={groups}
            value={(r) => r.matched}
            tileKey={(r) => r.cap.id}
            tileLabel={(r) => r.cap.name}
            tileSub={(r) => (r.matched > 0 ? `${n(r.matched)} old matched` : "none matched yet")}
            tileClass={(r) =>
              r.matched > 0 ? "bg-muted text-foreground/80" : "bg-muted/40 text-muted-foreground"
            }
            info={(r) => (
              <span>
                <span className="font-medium text-foreground">{r.cap.name}</span> ·{" "}
                {r.matched > 0
                  ? `${n(r.matched)} old ${r.matched === 1 ? "feature" : "features"} matched so far`
                  : "no old feature matched yet"}{" "}
                · not compared yet
              </span>
            )}
            hint="Point at a capability to see how many old features are matched to it so far."
          />
        ) : (
          <div className="flex h-80 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
            The new app's capabilities show here once it is read.
          </div>
        )}
      </div>
    </div>
  );
}
