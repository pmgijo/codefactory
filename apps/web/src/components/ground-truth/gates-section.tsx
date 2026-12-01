import type { GroundTruthResponse, ProposedGate } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Package } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { groundTruthKeys } from "@/lib/ground-truth";
import { cn } from "@/lib/utils";

const STAGE_LABEL = { turn: "After each turn", pr: "Once per pushed head" } as const;

/** A gate is ticked to start with when it is new and needs nothing installed. */
function initialChoice(data: GroundTruthResponse): Set<string> {
  return new Set(
    data.groundTruth.proposal.gates
      .filter((g) => g.needsInstall.length === 0 && !data.currentChecks.includes(g.command))
      .map((g) => g.id),
  );
}

function GateRow({
  gate,
  applied,
  chosen,
  onToggle,
}: {
  gate: ProposedGate;
  applied: boolean;
  chosen: boolean;
  onToggle: () => void;
}) {
  const id = `gate-${gate.id}`;
  return (
    <li className="flex gap-3 px-3.5 py-2.5" data-testid="ground-truth-gate">
      <input
        id={id}
        type="checkbox"
        className="mt-1 size-3.5 accent-primary"
        checked={applied || chosen}
        disabled={applied}
        onChange={onToggle}
      />
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer space-y-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[13px] font-medium">{gate.name ?? gate.command}</span>
          <span className="text-2xs text-muted-foreground">
            {STAGE_LABEL[gate.stage ?? "turn"]} · {gate.kind ?? "other"} · {gate.tool}
          </span>
          {applied && (
            <span className="inline-flex items-center gap-1 text-2xs text-status-done">
              <Check className="size-3" /> In project.json
            </span>
          )}
        </span>
        <code className="block break-all font-mono text-xs">{gate.command}</code>
        <span className="block text-2xs text-muted-foreground">
          {gate.reason}
          {gate.ciCheck && <> · the same as the CI check “{gate.ciCheck}”</>}
        </span>
        {gate.needsInstall.length > 0 && (
          <span className="flex items-center gap-1 text-2xs text-status-waiting">
            <Package className="size-3" />
            Needs <code className="font-mono">{gate.needsInstall.join(", ")}</code> as a dev
            dependency first. CodeFactory installs nothing.
          </span>
        )}
      </label>
    </li>
  );
}

/**
 * The gates the scan proposes, with **Apply**, which writes the chosen ones into
 * `.codefactory/project.json` (§12.8). Rows the preset left out say why.
 */
export function GatesSection({
  projectId,
  data,
}: {
  projectId: string;
  data: GroundTruthResponse;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState(() => initialChoice(data));
  const { gates, omitted } = data.groundTruth.proposal;
  const isApplied = (g: ProposedGate) => data.currentChecks.includes(g.command);
  const picked = gates.filter((g) => chosen.has(g.id) && !isApplied(g));
  const apply = useMutation({
    mutationFn: () =>
      client.groundTruth.apply(
        projectId,
        picked.map((g) => g.id),
      ),
    onSuccess: (res) => {
      toast.success(`${res.added.length} ${res.added.length === 1 ? "gate" : "gates"} added`, {
        description: `Written to ${res.file}. Commit it when you're ready; gates hold new sessions from now on.`,
      });
      setChosen(new Set());
      void queryClient.invalidateQueries({ queryKey: groundTruthKeys.view(projectId) });
    },
    onError: (e) => toast.error("Couldn't apply the gates", { description: e.message }),
  });
  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <section aria-label="Proposed gates" data-testid="ground-truth-gates">
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>Proposed gates</SectionLabel>
        <Button
          size="sm"
          className="ml-auto"
          disabled={picked.length === 0 || apply.isPending}
          onClick={() => apply.mutate()}
          data-testid="ground-truth-apply"
        >
          Apply {picked.length > 0 ? picked.length : ""} {picked.length === 1 ? "gate" : "gates"}
        </Button>
      </div>
      <p className="mb-2 text-2xs text-muted-foreground">
        Nothing is switched on until you apply it. Apply writes the ticked gates into{" "}
        <code className="font-mono">.codefactory/project.json</code> in the project's folder;
        committing it is yours.
      </p>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {gates.length === 0 && (
          <li className="px-3.5 py-3 text-[13px] text-muted-foreground">No gates proposed.</li>
        )}
        {gates.map((g) => (
          <GateRow
            key={g.id}
            gate={g}
            applied={isApplied(g)}
            chosen={chosen.has(g.id)}
            onToggle={() => toggle(g.id)}
          />
        ))}
        {omitted.map((o) => (
          <li key={o.id} className="px-3.5 py-2.5 text-[13px]" data-testid="ground-truth-omitted">
            <span className="font-medium text-muted-foreground line-through decoration-muted-foreground/40">
              {o.tool}
            </span>
            <span className="block text-2xs text-muted-foreground">Left out: {o.reason}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Tool configs proposed as protected paths (§5.8), with their own Apply. */
export function ProtectedPathsSection({
  projectId,
  data,
}: {
  projectId: string;
  data: GroundTruthResponse;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const proposed = data.groundTruth.proposal.protectedPaths;
  const current = new Set(data.currentProtectedPaths);
  const [chosen, setChosen] = useState(
    () => new Set(proposed.map((p) => p.glob).filter((g) => !current.has(g))),
  );
  const picked = [...chosen].filter((g) => !current.has(g));
  const apply = useMutation({
    mutationFn: () => client.groundTruth.protectPaths(projectId, picked),
    onSuccess: (res) => {
      queryClient.setQueryData(groundTruthKeys.view(projectId), res);
      setChosen(new Set());
      toast.success("Protected paths added", {
        description: "A change to them now comes to a person in the factory modes.",
      });
    },
    onError: (e) => toast.error("Couldn't add the protected paths", { description: e.message }),
  });
  if (proposed.length === 0) return null;
  return (
    <section aria-label="Protected paths" data-testid="ground-truth-protected">
      <div className="mb-2 flex items-center gap-2">
        <SectionLabel>Protected paths</SectionLabel>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          disabled={picked.length === 0 || apply.isPending}
          onClick={() => apply.mutate()}
        >
          Protect {picked.length > 0 ? picked.length : ""} {picked.length === 1 ? "path" : "paths"}
        </Button>
      </div>
      <p className="mb-2 text-2xs text-muted-foreground">
        A builder works where it can edit these configs. Protected, a change to them is escalated to
        a person in the factory modes; in every mode the diff rules flag a weakened gate config.
      </p>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {proposed.map((p) => {
          const done = current.has(p.glob);
          const id = `protect-${p.glob}`;
          return (
            <li key={p.glob} className={cn("flex gap-3 px-3.5 py-2", done && "opacity-70")}>
              <input
                id={id}
                type="checkbox"
                className="mt-1 size-3.5 accent-primary"
                checked={done || chosen.has(p.glob)}
                disabled={done}
                onChange={() =>
                  setChosen((prev) => {
                    const next = new Set(prev);
                    if (next.has(p.glob)) next.delete(p.glob);
                    else next.add(p.glob);
                    return next;
                  })
                }
              />
              <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                <code className="block break-all font-mono text-xs">{p.glob}</code>
                <span className="block text-2xs text-muted-foreground">
                  {done ? "Protected" : p.reason}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
