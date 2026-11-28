import { ContextImportRequest } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ContextFormPage } from "@/components/context/form-page";
import { EMPTY_IMPORT, type ImportSiteDraft, limitsText } from "@/components/context/import-limits";
import { ImportSiteFields } from "@/components/context/import-site-fields";
import { ImportSteps } from "@/components/context/import-steps";
import { useClient } from "@/lib/api";
import { contextKeys, slugFromInput } from "@/lib/context";
import { useProject } from "@/lib/queries";

/**
 * Import from a website (§12.7), as a page of its own: starts the staged import (collect, plan,
 * write, check) and opens its live view. The steps and the promise that a person approves every
 * draft sit beside the form. Checked drafts arrive under To review; nothing reaches the library,
 * or any other agent, until a person approves it.
 */
export function ContextImportNewPage({ projectId }: { projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const project = useProject(projectId);
  const [form, setForm] = useState<ImportSiteDraft>(EMPTY_IMPORT);
  const dir = slugFromInput(form.folder);
  const request = ContextImportRequest.safeParse({
    url: form.url,
    maxPages: form.maxPages,
    maxDepth: form.maxDepth,
    maxAgents: form.maxAgents,
    budget: { usd: form.budgetUsd },
    ...(dir ? { dir } : {}),
    ...(form.notes.trim() ? { notes: form.notes } : {}),
  });
  const start = useMutation({
    mutationFn: () => {
      if (!request.success) throw new Error("Check the address and the limits");
      return client.context.importSite(projectId, request.data);
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: contextKeys.imports(projectId) });
      if (res.status === "started") {
        toast.success("Import started", {
          description:
            "Watch it here. If the site needs a sign-in, do it in the collector's browser when it asks.",
        });
      } else {
        toast.info("An import of this site hasn't finished: here it is");
      }
      // Either way, the import's live view is where to look.
      void navigate({
        to: "/projects/$projectId/context/imports/$importId",
        params: { projectId, importId: res.importId },
      });
    },
    onError: (e) => toast.error("Couldn't start the import", { description: e.message }),
  });
  const ready = request.success && !start.isPending;

  return (
    <ContextFormPage
      projectId={projectId}
      icon={<Globe />}
      title="Import context from a website"
      meta={project?.name}
      intro="Agents read a site and propose documents. You review every draft before any agent sees it."
      note={`${limitsText(form)}. It stops and asks you if the budget is reached.`}
      submit={{
        form: `${id}-form`,
        label: "Start import",
        busyLabel: "Starting…",
        disabled: !ready,
        busy: start.isPending,
      }}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <form
          id={`${id}-form`}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) start.mutate();
          }}
        >
          <ImportSiteFields
            id={id}
            value={form}
            onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
          />
        </form>
        <ImportSteps />
      </div>
    </ContextFormPage>
  );
}
