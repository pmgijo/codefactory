import type { AddBriefSourceRequest, BriefView } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { SectionLabel } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useClient } from "@/lib/api";
import { requirementsKeys, useBriefChange } from "@/lib/requirements";
import { AddSourceDialog, ICONS } from "./add-source-dialog";

function SourcePreview({
  projectId,
  briefId,
  sourceId,
  title,
  onClose,
}: {
  projectId: string;
  briefId: string;
  sourceId: string;
  title: string;
  onClose: () => void;
}) {
  const client = useClient();
  const { data } = useQuery({
    queryKey: requirementsKeys.source(projectId, briefId, sourceId),
    queryFn: () => client.requirements.sourceText(projectId, briefId, sourceId),
  });
  const text = data?.text ?? null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {sourceId} · {title}
          </DialogTitle>
        </DialogHeader>
        <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
          {text ?? "Loading…"}
        </pre>
      </DialogContent>
    </Dialog>
  );
}

/** The brief's sources: what the analyst reads and cites. */
export function SourcesPanel({ projectId, view }: { projectId: string; view: BriefView }) {
  const client = useClient();
  const b = view.brief;
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<{ id: string; title: string } | null>(null);
  const add = useBriefChange(
    projectId,
    b.id,
    (req: AddBriefSourceRequest) => client.requirements.addSource(projectId, b.id, req),
    { success: "Source added" },
  );
  const remove = useBriefChange(projectId, b.id, (id: string) =>
    client.requirements.removeSource(projectId, b.id, id),
  );
  return (
    <aside className="min-h-0 overflow-y-auto p-4" aria-label="Sources">
      <div className="mb-2 flex items-center justify-between">
        <SectionLabel>Sources</SectionLabel>
        <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
          <Plus /> Add
        </Button>
      </div>
      {b.sources.length === 0 && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full rounded-lg border border-dashed border-border p-4 text-left text-2xs text-muted-foreground hover:border-input hover:text-foreground"
        >
          Add the meeting's transcript, the chat, documents, links or Jira issues.
        </button>
      )}
      <ul className="space-y-0.5">
        {b.sources.map((s) => (
          <li
            key={s.id}
            className="group flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-muted/60"
          >
            <span className="mt-0.5 text-muted-foreground [&_svg]:size-3.5">{ICONS[s.kind]}</span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => setPreview({ id: s.id, title: s.title })}
            >
              <span className="block truncate text-[13px]">{s.title}</span>
              <span className="block text-3xs text-muted-foreground">
                {s.id} · {s.chars.toLocaleString()} chars
                {s.masked > 0 && ` · ${s.masked} masked`}
                {s.truncated && " · cut"}
              </span>
            </button>
            <Button
              size="icon-xs"
              variant="ghost"
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={`Remove ${s.title}`}
              onClick={() => remove.mutate(s.id)}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <AddSourceDialog
        open={adding}
        onOpenChange={setAdding}
        onAdd={(req) => add.mutateAsync(req)}
      />
      {preview && (
        <SourcePreview
          projectId={projectId}
          briefId={b.id}
          sourceId={preview.id}
          title={preview.title}
          onClose={() => setPreview(null)}
        />
      )}
    </aside>
  );
}
