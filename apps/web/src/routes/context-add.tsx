import { CONTEXT_DIR, ContextSlug } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BookOpen } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ContextFormPage } from "@/components/context/form-page";
import { EMPTY_DOC, type NewDocDraft, NewDocForm } from "@/components/context/new-doc-form";
import { NewDocPreview } from "@/components/context/new-doc-preview";
import { useClient } from "@/lib/api";
import { contextKeys, slugFromInput, useContextLibrary } from "@/lib/context";
import { newDocContents, splitTerms } from "@/lib/context-draft";
import { useProject } from "@/lib/queries";
import { useDebouncedValue } from "@/lib/search";

/**
 * Add a context document (§12.7), as a page of its own: where it lives, what it is called, the
 * words that bring it into a brief and its text, beside what agents will see of it. It opens in
 * the editor afterwards for everything else. Nothing is saved until Add.
 */
export function ContextAddPage({ projectId }: { projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const project = useProject(projectId);
  const { data: library } = useContextLibrary(projectId);
  const dir = library?.dir ?? CONTEXT_DIR;
  const [form, setForm] = useState<NewDocDraft>(EMPTY_DOC);

  const slug = slugFromInput(form.path);
  const slugOk = ContextSlug.safeParse(slug).success;
  const exists = slugOk && (library?.docs.some((d) => d.slug === slug) ?? false);
  const keywords = splitTerms(form.keywords);
  const title = form.title.trim();
  const contents = useDebouncedValue(newDocContents({ title, keywords, body: form.body }), 250);
  const preview = useQuery({
    queryKey: ["context", "preview", projectId, contents],
    queryFn: () => client.context.preview(projectId, contents),
    enabled: title !== "",
    placeholderData: (previous) => previous,
  });

  const create = useMutation({
    mutationFn: () =>
      client.context.create(projectId, { slug, meta: { title, keywords }, body: form.body }),
    onSuccess: (res) => {
      toast.success("Document added", {
        description: `${dir}/${res.doc.slug}.md: commit it to share it`,
      });
      void queryClient.invalidateQueries({ queryKey: contextKeys.all });
      void navigate({
        to: "/projects/$projectId/context",
        params: { projectId },
        search: { doc: res.doc.slug },
      });
    },
    onError: (e) => toast.error("Couldn't add the document", { description: e.message }),
  });
  const ready = slugOk && title !== "" && !exists && !create.isPending;

  return (
    <ContextFormPage
      projectId={projectId}
      icon={<BookOpen />}
      title="Add a context document"
      meta={project?.name}
      intro="A policy, an architecture note or a domain rule your agents should work to. It is saved as a Markdown file in the project; commit it so every worktree has it."
      note="Nothing is saved until you add it."
      submit={{
        form: `${id}-form`,
        label: "Add document",
        busyLabel: "Adding…",
        disabled: !ready,
        busy: create.isPending,
      }}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <NewDocForm
          id={id}
          value={form}
          onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) create.mutate();
          }}
          dir={dir}
          slug={slug}
          slugOk={slugOk}
          exists={exists}
        />
        <NewDocPreview preview={preview.data} keywords={keywords} hasTitle={title !== ""} />
      </div>
    </ContextFormPage>
  );
}
