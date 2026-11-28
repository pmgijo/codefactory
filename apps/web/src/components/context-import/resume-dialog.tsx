import type { ContextImportBudget, ContextImportView } from "@codefactory/contracts";
import { Play } from "lucide-react";
import { useId, useState } from "react";
import { Field } from "@/components/automations/form-bits";
import { NumberField } from "@/components/common/number-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { spendText } from "./board";

/** "$3.00", "500k tokens" or both: what the import may spend. */
export function budgetText(budget: ContextImportBudget): string {
  return [
    budget.usd !== undefined ? `$${budget.usd.toFixed(2)}` : null,
    budget.tokens !== undefined ? `${Math.round(budget.tokens / 1000)}k tokens` : null,
  ]
    .filter(Boolean)
    .join(" or ");
}

/**
 * Resume a stopped or failed import (§12.7), with a higher dollar budget when the person gives
 * one. It carries on from the stage it was at.
 */
export function ResumeImportDialog({
  open,
  view,
  busy,
  error,
  onClose,
  onResume,
}: {
  open: boolean;
  view: ContextImportView;
  busy: boolean;
  /** Why the last attempt to resume was refused; shown until the next attempt. */
  error: string | null;
  onClose: () => void;
  /** `budget` is set only when the person changed it. */
  onResume: (budget?: ContextImportBudget) => void;
}) {
  const id = useId();
  const current = view.import.request.budget;
  const [usd, setUsd] = useState<number | null>(current.usd ?? null);
  const changed = usd !== null && usd !== current.usd;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="import-resume-dialog">
        <DialogHeader>
          <DialogTitle>Resume the import</DialogTitle>
          <DialogDescription>
            It carries on from the stage it was at.
            {view.import.reason ? ` It stopped because: ${view.import.reason}.` : ""}
          </DialogDescription>
        </DialogHeader>
        <Field
          label="Budget in dollars"
          htmlFor={`${id}-usd`}
          help={`Spent so far: ${spendText(view.spend.total)}. An import at or over its budget stops again at once.`}
        >
          <NumberField
            id={`${id}-usd`}
            value={usd}
            min={0.1}
            max={500}
            decimal
            optional
            onChange={setUsd}
          />
        </Field>
        {error && (
          <p
            role="alert"
            className="rounded-md border border-status-failed/30 bg-status-failed/[0.06] px-3 py-2 text-2xs text-status-failed"
            data-testid="import-resume-error"
          >
            Not resumed: {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => onResume(changed && usd !== null ? { ...current, usd } : undefined)}
          >
            <Play /> {busy ? "Resuming…" : "Resume"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
