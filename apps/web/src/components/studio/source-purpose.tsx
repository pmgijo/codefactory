import type { StudioSource, StudioSourcePurpose, StudioSourceUse } from "@codefactory/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";

/** What a source can be used for, with what Studio then does with it. */
export const USES: { key: StudioSourceUse; label: string; line: string; example: string }[] = [
  {
    key: "needs",
    label: "What people need",
    line: "Requests, problems and goals. The gap analysis looks for what is missing.",
    example: "For example: only the part about renewals matters",
  },
  {
    key: "rules",
    label: "Rules to follow",
    line: "Policies and procedures. The work has to keep to them.",
    example: "For example: this applies to church admins only",
  },
  {
    key: "style",
    label: "Style to follow",
    line: "How things should look and read. Never a gap; passed to whoever builds. Studio reads the words, and the builder gets the link to look at.",
    example: "For example: match its header and cards, not its colours",
  },
  {
    key: "background",
    label: "Background",
    line: "Helps the agents understand. Nothing in it is a request.",
    example: "For example: how our churches are organised",
  },
];

export const useLabel = (use: StudioSourceUse) => USES.find((u) => u.key === use)?.label ?? "";

/** The "What is this for?" fields: one choice, what it does, and a note in the person's words. */
export function PurposeFields({
  value,
  onChange,
}: {
  value: StudioSourcePurpose;
  onChange: (next: StudioSourcePurpose) => void;
}) {
  const chosen = USES.find((u) => u.key === value.use);
  return (
    <div className="space-y-1.5" data-testid="studio-source-purpose">
      <fieldset className="m-0 space-y-1 p-0">
        <legend className="text-2xs text-muted-foreground">What is this for?</legend>
        <div className="flex flex-wrap gap-1">
          {USES.map((u) => (
            <button
              key={u.key}
              type="button"
              aria-pressed={value.use === u.key}
              onClick={() => onChange({ ...value, use: u.key })}
              className={cn(
                "h-7 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:text-foreground",
                value.use === u.key && "border-primary bg-primary/10 font-medium text-foreground",
              )}
            >
              {u.label}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="text-2xs text-muted-foreground">{chosen?.line}</p>
      <Textarea
        aria-label="How to use it (optional)"
        placeholder={`How to use it (optional). ${chosen?.example ?? ""}`}
        value={value.useNote}
        maxLength={500}
        rows={2}
        onChange={(e) => onChange({ ...value, useNote: e.target.value })}
        className="min-h-14 text-xs"
      />
    </div>
  );
}

/** Change what a source is for, under its row; it is then read again for that. */
export function EditPurpose({
  projectId,
  source,
  onDone,
}: {
  projectId: string;
  source: StudioSource;
  onDone: () => void;
}) {
  const [value, setValue] = useState<StudioSourcePurpose>({
    use: source.use,
    useNote: source.useNote,
  });
  const save = useStudioAction(projectId, (c, id, v: StudioSourcePurpose) =>
    c.studio.setSourcePurpose(id, source.id, v),
  );
  return (
    <div className="space-y-2 pb-3">
      <PurposeFields value={value} onChange={setValue} />
      <div className="flex gap-1.5">
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => save.mutate(value, { onSuccess: onDone })}
        >
          Save and read again
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
