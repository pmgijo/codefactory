import { CONTEXT_IMPORT_MAX_AGENTS, CONTEXT_IMPORT_MAX_PAGES } from "@codefactory/contracts";
import { useState } from "react";
import { Field } from "@/components/automations/form-bits";
import { NumberField } from "@/components/common/number-field";
import { Button } from "@/components/ui/button";

/** What the Import from site form holds, as typed. */
export interface ImportSiteDraft {
  url: string;
  maxPages: number;
  maxDepth: number;
  maxAgents: number;
  budgetUsd: number;
  folder: string;
  notes: string;
}

export const EMPTY_IMPORT: ImportSiteDraft = {
  url: "",
  maxPages: 15,
  maxDepth: 1,
  maxAgents: 2,
  budgetUsd: 3,
  folder: "",
  notes: "",
};

export type ImportChange = (patch: Partial<ImportSiteDraft>) => void;

/** The limits as one line, so the defaults can be read without opening them. */
export function limitsText(v: ImportSiteDraft): string {
  const deep =
    v.maxDepth === 0 ? "start page only" : `${v.maxDepth} link${v.maxDepth === 1 ? "" : "s"} deep`;
  return `${v.maxPages} pages · ${deep} · ${v.maxAgents} agents at once · $${v.budgetUsd} budget`;
}

/** The four limits of an import: one line until Edit is pressed. */
export function ImportLimits({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ImportSiteDraft;
  onChange: ImportChange;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg border border-border bg-card" data-testid="import-limits">
      <div className="flex items-center gap-2 px-3 py-2 text-[13px]">
        <span className="font-medium">Limits</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{limitsText(value)}</span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Done" : "Edit"}
        </Button>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-3 px-3 pb-3">
          <Field label="Pages at most" htmlFor={`${id}-pages`}>
            <NumberField
              id={`${id}-pages`}
              value={value.maxPages}
              min={1}
              max={CONTEXT_IMPORT_MAX_PAGES}
              onChange={(maxPages) => onChange({ maxPages })}
            />
          </Field>
          <Field label="Links deep" htmlFor={`${id}-depth`} help="0 reads only the start page.">
            <NumberField
              id={`${id}-depth`}
              value={value.maxDepth}
              min={0}
              max={3}
              onChange={(maxDepth) => onChange({ maxDepth })}
            />
          </Field>
          <Field label="Agents at once" htmlFor={`${id}-agents`}>
            <NumberField
              id={`${id}-agents`}
              value={value.maxAgents}
              min={1}
              max={CONTEXT_IMPORT_MAX_AGENTS}
              onChange={(maxAgents) => onChange({ maxAgents })}
            />
          </Field>
          <Field
            label="Budget in dollars"
            htmlFor={`${id}-budget`}
            help="The import stops and asks you when it is reached."
          >
            <NumberField
              id={`${id}-budget`}
              value={value.budgetUsd}
              min={0.1}
              max={500}
              decimal
              onChange={(budgetUsd) => onChange({ budgetUsd })}
            />
          </Field>
        </div>
      )}
    </div>
  );
}
