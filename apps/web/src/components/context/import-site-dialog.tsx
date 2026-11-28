import { ContextImportRequest } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useClient } from "@/lib/api";
import { contextKeys, slugFromInput } from "@/lib/context";
import { EMPTY_IMPORT, type ImportSiteDraft, ImportSiteFields } from "./import-site-fields";

/**
 * Import from a website (§12.7): starts the staged import (collect, plan, write, check) and opens
 * its live view. Checked drafts arrive under To review; nothing reaches the library, or any
 * other agent, until a person approves it.
 */
export function ImportSiteDialog({ projectId }: { projectId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const id = useId();
  const [open, setOpen] = useState(false);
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
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: contextKeys.imports(projectId) });
      if (res.status === "started") {
        setForm(EMPTY_IMPORT);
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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Globe /> Import from site
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import context from a website</DialogTitle>
          <DialogDescription>
            One agent reads the page and its child pages, another groups them into topics, one per
            topic writes a draft, and a separate one checks each draft against its pages. You review
            every draft before any agent sees it.
          </DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (request.success) start.mutate();
          }}
        >
          <ImportSiteFields
            id={id}
            value={form}
            onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
          />
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={!request.success || start.isPending}>
            {start.isPending ? "Starting…" : "Start import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
