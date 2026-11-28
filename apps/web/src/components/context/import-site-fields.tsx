import { Field } from "@/components/automations/form-bits";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { type ImportChange, ImportLimits, type ImportSiteDraft } from "./import-limits";

/** The fields of the Import from site form (§12.7): the start page, a hint, its limits and a folder. */
export function ImportSiteFields({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ImportSiteDraft;
  onChange: ImportChange;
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
      <Field label="What to look for (optional)" htmlFor={`${id}-notes`}>
        <Textarea
          id={`${id}-notes`}
          value={value.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          rows={3}
          placeholder="Only the lending policies; skip HR pages."
        />
      </Field>
      <ImportLimits id={id} value={value} onChange={onChange} />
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
    </>
  );
}
