import type { ModelMultiplier, UsageSettings } from "@codefactory/contracts";
import { Plus, Sigma, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { NumberField } from "@/components/common/number-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSnapshotData } from "@/lib/queries";
import { useBudgets, useSaveUsageSettings, useUsageSettings } from "./api";
import { localToday } from "./format";

interface Draft {
  provider: string;
  model: string;
  multiplier: number;
  sourceUrl: string;
}

/**
 * Credits per request by model, for `credits` budgets (§12.6). None ship with CodeFactory: the
 * user copies them from their plan, and a model without one counts 1. Models used this period
 * that have none are listed so they can be filled in.
 */
export function MultipliersPanel() {
  const settings = useUsageSettings();
  const budgets = useBudgets();
  const save = useSaveUsageSettings();
  const runnerProviders = useSnapshotData((s) => s.runner.providers, []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const current: UsageSettings | undefined = settings.data?.settings;
  const statuses = budgets.data?.providers ?? [];
  const creditBudgets = statuses.filter((s) => s.budget.unit === "credits");
  const list = current?.multipliers ?? [];
  // Shown once credits are in use or a multiplier exists; otherwise it is noise.
  if (creditBudgets.length === 0 && list.length === 0) return null;

  const nameOf = (id: string) =>
    runnerProviders.find((p) => p.id === id)?.displayName ??
    statuses.find((s) => s.budget.provider === id)?.providerName ??
    id;
  const providerIds = [
    ...new Set([
      ...creditBudgets.map((s) => s.budget.provider),
      ...runnerProviders.map((p) => p.id),
    ]),
  ];
  const missing = creditBudgets.flatMap((s) =>
    s.unmultipliedModels.map((model) => ({ provider: s.budget.provider, model })),
  );

  const persist = (next: ModelMultiplier[], message: string) => {
    if (!current) return;
    save.mutate(
      { ...current, multipliers: next },
      { onSuccess: () => toast.success(message), onError: (e) => toast.error(e.message) },
    );
  };

  const saveDraft = () => {
    if (!draft) return;
    if (!draft.model.trim()) {
      toast.error("Enter a model id or prefix");
      return;
    }
    if (!(draft.multiplier >= 0)) {
      toast.error("Enter a multiplier of 0 or more");
      return;
    }
    const url = draft.sourceUrl.trim();
    const entry: ModelMultiplier = {
      provider: draft.provider,
      model: draft.model.trim(),
      multiplier: draft.multiplier,
      asOf: localToday(),
      ...(url ? { sourceUrl: url } : {}),
    };
    const rest = list.filter((m) => !(m.provider === entry.provider && m.model === entry.model));
    persist([...rest, entry], "Multiplier saved");
    setDraft(null);
  };

  const start = (provider: string, model = "") =>
    setDraft({ provider, model, multiplier: 1, sourceUrl: "" });

  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3" data-testid="multipliers">
      <div className="flex items-center gap-2">
        <Sigma className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-medium">Credit multipliers</h3>
        {!draft && (
          <Button
            variant="outline"
            size="xs"
            className="ml-auto"
            disabled={!current || providerIds.length === 0}
            onClick={() => start(providerIds[0] ?? "")}
          >
            <Plus /> Add multiplier
          </Button>
        )}
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">
        Credits are one request per turn times the model's multiplier. A model without a multiplier
        counts as 1 per request. Copy the numbers from your company's plan or the provider's
        published model multipliers (for GitHub Copilot, GitHub's list of model multipliers); none
        are built in.
      </p>
      {missing.length > 0 && (
        <div
          className="mt-2 rounded-md bg-muted/60 px-2.5 py-2 text-xs"
          data-testid="missing-multipliers"
        >
          <div className="font-medium">No multiplier yet (counted as 1):</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {missing.map((m) => (
              <Button
                key={`${m.provider}:${m.model}`}
                variant="outline"
                size="xs"
                onClick={() => start(m.provider, m.model)}
                aria-label={`Add a multiplier for ${m.model}`}
              >
                <Plus /> {nameOf(m.provider)} · {m.model}
              </Button>
            ))}
          </div>
        </div>
      )}
      {list.length > 0 && (
        <div className="mt-2 divide-y divide-border text-xs">
          {list.map((m) => (
            <div key={`${m.provider}:${m.model}`} className="flex items-center gap-2 py-1.5">
              <span className="text-muted-foreground">{nameOf(m.provider)}</span>
              <span className="font-mono">{m.model}</span>
              <span className="ml-auto tabular-nums">× {m.multiplier}</span>
              <span className="text-2xs text-muted-foreground">
                as of {m.asOf}
                {m.sourceUrl && (
                  <>
                    {" · "}
                    <a href={m.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                      source
                    </a>
                  </>
                )}
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Delete the multiplier for ${m.model}`}
                onClick={() =>
                  persist(
                    list.filter((x) => !(x.provider === m.provider && x.model === m.model)),
                    "Multiplier removed",
                  )
                }
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
      {draft && (
        <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_1.4fr_0.6fr_1.6fr]">
            <Select
              value={draft.provider}
              onValueChange={(provider) => setDraft({ ...draft, provider })}
            >
              <SelectTrigger size="sm" aria-label="Provider" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {providerIds.map((id) => (
                  <SelectItem key={id} value={id}>
                    {nameOf(id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Model id or prefix"
              className="h-7 font-mono text-xs"
              placeholder="Model id or prefix"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            />
            <NumberField
              aria-label="Credits per request"
              decimal
              min={0}
              className="h-7"
              value={draft.multiplier}
              onChange={(multiplier) => setDraft({ ...draft, multiplier })}
              placeholder="×"
            />
            <Input
              aria-label="Source URL (optional)"
              className="h-7 text-xs"
              placeholder="Source URL (optional)"
              value={draft.sourceUrl}
              onChange={(e) => setDraft({ ...draft, sourceUrl: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-1">
            <Button size="sm" variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveDraft} disabled={save.isPending}>
              Save
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
