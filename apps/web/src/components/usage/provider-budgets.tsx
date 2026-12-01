import type {
  BudgetUnit,
  ProviderBudget,
  ProviderBudgetPeriod,
  ProviderBudgetStatus,
  UsageSettings,
} from "@codefactory/contracts";
import { Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { NumberField } from "@/components/common/number-field";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { useBudgets, useSaveUsageSettings, useUsageSettings } from "./api";
import {
  exactAmount,
  PERIOD_LABEL,
  periodDates,
  STATE_TEXT,
  UNIT_HELP,
  UNIT_LABEL,
} from "./budget-format";
import { BudgetBar } from "./budget-meter";

function BudgetRow({
  status,
  onEdit,
  onDelete,
}: {
  status: ProviderBudgetStatus;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { budget, providerName, state } = status;
  return (
    <div className="space-y-1.5 py-3" data-testid="provider-budget-row" data-state={state}>
      <div className="flex items-center gap-2 text-xs">
        <span className="font-medium">{providerName}</span>
        <span className="truncate text-muted-foreground">
          · {budget.period === "weekly" ? "per week" : "per month"} ·{" "}
          {periodDates(status.periodStart, status.periodEnd)}
          {budget.enabled ? "" : " · alerts off"}
        </span>
        <span
          className={cn(
            "ml-auto shrink-0 text-2xs",
            state === "ok" ? "text-muted-foreground" : "font-medium text-foreground",
          )}
        >
          {STATE_TEXT[state]}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Edit ${providerName} budget`}
          onClick={onEdit}
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Delete ${providerName} budget`}
          onClick={onDelete}
        >
          <Trash2 />
        </Button>
      </div>
      <BudgetBar status={status} className="h-1.5" />
      <div className="text-2xs text-muted-foreground tabular-nums">
        {exactAmount(status.used, budget.unit)} of {exactAmount(budget.limit, budget.unit)} (
        {Math.round(status.percent)}%){budget.unit === "usd" ? " · API-equivalent" : ""}
        {status.estimated ? ", partly estimated" : ""} · alert at {budget.warnAtPercent}%
      </div>
    </div>
  );
}

interface Draft {
  id: string | null;
  provider: string;
  unit: BudgetUnit;
  period: ProviderBudgetPeriod;
  limit: number;
  warnAtPercent: number;
}

function BudgetForm({
  draft,
  providers,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  providers: Array<{ id: string; name: string }>;
  saving: boolean;
  onChange: (next: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const name = providers.find((p) => p.id === draft.provider)?.name ?? draft.provider;
  return (
    <div
      className="mt-3 space-y-2 border-t border-border pt-3 text-xs"
      data-testid="provider-budget-form"
    >
      <div className="grid grid-cols-2 gap-2 md:grid-cols-[1.2fr_0.8fr_1.4fr_1.2fr_0.6fr]">
        <Select
          value={draft.provider}
          onValueChange={(provider) => onChange({ ...draft, provider })}
        >
          <SelectTrigger size="sm" aria-label="Provider" className="w-full">
            <SelectValue placeholder="Provider" />
          </SelectTrigger>
          <SelectContent>
            {providers.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <NumberField
          aria-label="Amount"
          decimal
          min={0}
          className="h-7"
          value={draft.limit}
          onChange={(limit) => onChange({ ...draft, limit })}
          placeholder="Amount"
        />
        <Select
          value={draft.unit}
          onValueChange={(v) => onChange({ ...draft, unit: v as BudgetUnit })}
        >
          <SelectTrigger size="sm" aria-label="Unit" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(UNIT_LABEL) as BudgetUnit[]).map((u) => (
              <SelectItem key={u} value={u}>
                {UNIT_LABEL[u]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={draft.period}
          onValueChange={(v) => onChange({ ...draft, period: v as ProviderBudgetPeriod })}
        >
          <SelectTrigger size="sm" aria-label="Period" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(PERIOD_LABEL) as ProviderBudgetPeriod[]).map((p) => (
              <SelectItem key={p} value={p}>
                {PERIOD_LABEL[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <NumberField
          aria-label="Alert at percent"
          min={1}
          max={100}
          className="h-7"
          value={draft.warnAtPercent}
          onChange={(warnAtPercent) => onChange({ ...draft, warnAtPercent })}
          placeholder="Alert %"
        />
      </div>
      <p className="text-2xs text-muted-foreground">{UNIT_HELP[draft.unit]}</p>
      {draft.provider && (
        <p className="text-2xs text-muted-foreground" data-testid="credit-help">
          Check with your admin what a {name} credit counts: tokens, premium requests or dollars.
          You can change this later.
        </p>
      )}
      <div className="flex justify-end gap-1">
        <Button size="sm" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={onSave} disabled={saving || !draft.provider}>
          Save
        </Button>
      </div>
    </div>
  );
}

/**
 * Per-provider budgets (§12.6): a company's weekly or monthly allowance for a provider, in
 * dollars, tokens or requests, with the use so far this period. Edited here; the top bar shows
 * the same figures.
 */
export function ProviderBudgetsPanel() {
  const budgets = useBudgets();
  const settings = useUsageSettings();
  const save = useSaveUsageSettings();
  const runnerProviders = useSnapshotData((s) => s.runner.providers, []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const current: UsageSettings | undefined = settings.data?.settings;
  const statuses = budgets.data?.providers ?? [];

  const providers = runnerProviders.map((p) => ({ id: p.id, name: p.displayName }));
  for (const s of statuses) {
    if (!providers.some((p) => p.id === s.budget.provider)) {
      providers.push({ id: s.budget.provider, name: s.providerName });
    }
  }

  const persist = (next: ProviderBudget[], message: string) => {
    if (!current) return;
    save.mutate(
      { ...current, providerBudgets: next },
      { onSuccess: () => toast.success(message), onError: (e) => toast.error(e.message) },
    );
  };

  const saveDraft = () => {
    if (!current || !draft) return;
    if (!(draft.limit > 0)) {
      toast.error("Enter an amount above 0");
      return;
    }
    const previous = current.providerBudgets.find((b) => b.id === draft.id);
    const budget: ProviderBudget = {
      id: draft.id ?? `pbudget-${Date.now().toString(36)}`,
      provider: draft.provider,
      unit: draft.unit,
      limit: draft.limit,
      period: draft.period,
      warnAtPercent: Math.min(100, Math.max(1, Math.round(draft.warnAtPercent))),
      enabled: previous?.enabled ?? true,
    };
    const next = previous
      ? current.providerBudgets.map((b) => (b.id === budget.id ? budget : b))
      : [...current.providerBudgets, budget];
    persist(next, previous ? "Budget updated" : "Budget added");
    setDraft(null);
  };

  return (
    <div
      className="rounded-xl border border-border bg-card px-4 py-3"
      data-testid="provider-budgets"
    >
      <div className="flex items-center gap-2">
        <Wallet className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-medium">Provider budgets</h3>
        {!draft && (
          <Button
            variant="outline"
            size="xs"
            className="ml-auto"
            disabled={!current}
            onClick={() =>
              setDraft({
                id: null,
                provider: providers[0]?.id ?? "",
                unit: "usd",
                period: "weekly",
                limit: 100,
                warnAtPercent: 80,
              })
            }
          >
            <Plus /> Add provider budget
          </Button>
        )}
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">
        The allowance your company gives per provider. Dollar figures are API-equivalent (what the
        work would cost on API credits), not your bill. Weeks run Monday to Sunday.
      </p>
      {budgets.data && statuses.length === 0 && !draft && (
        <p className="py-4 text-xs text-muted-foreground">No provider budgets yet.</p>
      )}
      <div className="divide-y divide-border">
        {statuses.map((s) => (
          <BudgetRow
            key={s.budget.id}
            status={s}
            onEdit={() => setDraft({ ...s.budget })}
            onDelete={() =>
              current &&
              persist(
                current.providerBudgets.filter((b) => b.id !== s.budget.id),
                "Budget removed",
              )
            }
          />
        ))}
      </div>
      {draft && (
        <BudgetForm
          draft={draft}
          providers={providers}
          saving={save.isPending}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={saveDraft}
        />
      )}
    </div>
  );
}
