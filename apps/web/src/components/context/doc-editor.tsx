import { contextFreshness } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CodeEditor } from "@/components/on-demand";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { contextKeys, refreshContext, useContextDoc } from "@/lib/context";
import { useDebouncedValue } from "@/lib/search";
import { DeleteContextDocDialog } from "./delete-doc-dialog";
import { ContextDocPreview } from "./doc-preview";

/**
 * One context document (§12.7): its file in the editor, front matter included, beside what the
 * server reads from the draft. Saving writes the file in the project's folder; committing it is
 * the user's, like the vision.
 */
export function ContextDocEditor({
  projectId,
  slug,
  dir,
  onDeleted,
}: {
  projectId: string;
  slug: string;
  /** The context folder, relative to the project. */
  dir: string;
  onDeleted: () => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const { data, error } = useContextDoc(projectId, slug);
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // CodeMirror keeps LF line endings; compare and edit the file in that form.
  const saved = data?.contents.replace(/\r\n/g, "\n");
  useEffect(() => setDraft(saved ?? null), [saved]);
  const settled = useDebouncedValue(draft ?? "", 250);
  const preview = useQuery({
    queryKey: ["context", "preview", projectId, settled],
    queryFn: () => client.context.preview(projectId, settled),
    enabled: draft !== null,
    placeholderData: (previous) => previous,
  });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: contextKeys.all });
  const save = useMutation({
    mutationFn: () => client.context.save(projectId, slug, draft ?? ""),
    onSuccess: () => {
      toast.success("Document saved", { description: `${dir}/${slug}.md: commit it to share it` });
      refresh();
    },
    onError: (e) => toast.error("Couldn't save the document", { description: e.message }),
  });
  const reviewed = useMutation({
    mutationFn: () => client.context.markReviewed(projectId, slug),
    onSuccess: () => {
      toast.success("Marked as reviewed today");
      refresh();
    },
    onError: (e) => toast.error("Couldn't mark it reviewed", { description: e.message }),
  });
  const remove = useMutation({
    mutationFn: () => client.context.remove(projectId, slug),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.success("Document deleted", { description: "Commit the removal to share it." });
      refreshContext(queryClient, contextKeys.doc(projectId, slug));
      onDeleted();
    },
    onError: (e) => toast.error("Couldn't delete the document", { description: e.message }),
  });

  if (error) return <div className="p-6 text-sm text-muted-foreground">{error.message}</div>;
  if (!data || draft === null) return <Skeleton className="m-6 h-64 rounded-xl" />;
  const dirty = draft !== saved;
  const valid = preview.data?.meta != null;
  const tracked = contextFreshness(data.doc.meta, new Date()) !== "untracked";
  const path = `${dir}/${slug}.md`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-1.5">
        <code className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
          {path}
        </code>
        {tracked && (
          <Button
            size="sm"
            variant="ghost"
            disabled={dirty || reviewed.isPending}
            title={
              dirty
                ? "Save your changes first"
                : "You checked it against its source: it is current as of today"
            }
            onClick={() => reviewed.mutate()}
          >
            <CheckCheck /> Mark reviewed
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          className="text-muted-foreground"
          aria-label={`Delete ${data.doc.meta.title}`}
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 />
        </Button>
        <Button
          size="sm"
          disabled={!dirty || !valid || save.isPending}
          title={valid ? undefined : "Fix the front matter first"}
          onClick={() => save.mutate()}
        >
          <Save /> {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 border-r border-border" data-testid="context-editor">
          <CodeEditor
            docKey={`context-${projectId}-${slug}`}
            path={`${slug}.md`}
            value={draft}
            onChange={setDraft}
            onSave={() => dirty && valid && save.mutate()}
          />
        </div>
        <aside className="hidden w-80 shrink-0 overflow-y-auto p-5 scroll-thin lg:block">
          <ContextDocPreview preview={preview.data} saved={data.doc} />
        </aside>
      </div>
      <DeleteContextDocDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={data.doc.meta.title}
        path={path}
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
