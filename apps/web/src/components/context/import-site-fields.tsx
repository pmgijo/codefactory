import { CONTEXT_IMPORT_MAX_AGENTS, CONTEXT_IMPORT_MAX_PAGES } from "@codefactory/contracts";
import { Field } from "@/components/automations/form-bits";
import { NumberField } from "@/components/common/number-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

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

/** The fields of the Import from site form (§12.7): the start page, its limits and a hint. */
export function ImportSiteFields({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ImportSiteDraft;
  onChange: (patch: Partial<ImportSiteDraft>) => void;
}) {
  return (
    <>
      <Field
        label="Start page"
        htmlFor={`${id}-url`}
        help="The collector stays on this site. For a site behind a sign-in, sign in yourself in its session's browser when it asks."
      >
        <Input
          id={`${id}-url`}
          type="url"
          value={value.url}
          onChange={(e) => onChange({ url: e.target.value })}
          placeholder="https://policies.example/lending/"
          autoFocus
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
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
      </div>
      <div className="grid grid-cols-2 gap-3">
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
      <Field
        label="Folder (optional)"
        htmlFor={`${id}-folder`}
        help="Where the documents go in the library. Empty: the planner chooses by topic."
      >
        <Input
          id={`${id}-folder`}
          value={value.folder}
          onChange={(e) => onChange({ folder: e.target.value })}
          placeholder="regulatory"
          className="font-mono"
        />
      </Field>
      <Field label="What to look for (optional)" htmlFor={`${id}-notes`}>
        <Textarea
          id={`${id}-notes`}
          value={value.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          rows={3}
          placeholder="Only the lending policies; skip HR pages."
        />
      </Field>
    </>
  );
}
