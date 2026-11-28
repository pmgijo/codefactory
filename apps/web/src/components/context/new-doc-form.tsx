import type { FormEvent } from "react";
import { Field } from "@/components/automations/form-bits";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

/** What the Add document form holds, as typed. */
export interface NewDocDraft {
  path: string;
  title: string;
  keywords: string;
  body: string;
}

export const EMPTY_DOC: NewDocDraft = { path: "", title: "", keywords: "", body: "" };

/** The fields of the Add document form (§12.7): where it lives, its title, keywords and text. */
export function NewDocForm({
  id,
  value,
  onChange,
  onSubmit,
  dir,
  slug,
  slugOk,
  exists,
}: {
  id: string;
  value: NewDocDraft;
  onChange: (patch: Partial<NewDocDraft>) => void;
  onSubmit: (e: FormEvent) => void;
  dir: string;
  slug: string;
  slugOk: boolean;
  /** A document is already saved at this path. */
  exists: boolean;
}) {
  return (
    <form id={`${id}-form`} className="space-y-4" onSubmit={onSubmit}>
      <Field
        label="Path"
        htmlFor={`${id}-path`}
        help={
          exists ? (
            <span className="text-status-waiting">A document is already saved here.</span>
          ) : value.path && !slugOk ? (
            <span className="text-status-waiting">
              Use an area, an optional topic and a name: area/topic/document.
            </span>
          ) : (
            <span className="font-mono">
              {dir}/{slug || "area/topic/document"}.md
            </span>
          )
        }
      >
        <Input
          id={`${id}-path`}
          value={value.path}
          onChange={(e) => onChange({ path: e.target.value })}
          placeholder="regulatory/aml-kyc/cdd-requirements"
          className="font-mono"
          autoFocus
        />
      </Field>
      <Field label="Title" htmlFor={`${id}-title`}>
        <Input
          id={`${id}-title`}
          value={value.title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="CDD requirements"
        />
      </Field>
      <Field
        label="Keywords"
        htmlFor={`${id}-keywords`}
        help="Comma-separated. Work that mentions one of them gets this document's summary in its brief."
      >
        <Input
          id={`${id}-keywords`}
          value={value.keywords}
          onChange={(e) => onChange({ keywords: e.target.value })}
          placeholder="kyc, due diligence, onboarding"
        />
      </Field>
      <Field
        label="Text"
        htmlFor={`${id}-body`}
        help="Markdown. Its first paragraph is what briefs carry, unless you add a summary later."
      >
        <Textarea
          id={`${id}-body`}
          value={value.body}
          onChange={(e) => onChange({ body: e.target.value })}
          rows={16}
          className="font-mono text-[12px]"
          placeholder="Paste the document here."
        />
      </Field>
    </form>
  );
}
