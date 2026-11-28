import { ContextImportRequest } from "@codefactory/contracts";
import { useMutation } from "@tanstack/react-query";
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
import { slugFromInput } from "@/lib/context";
import { EMPTY_IMPORT, type ImportSiteDraft, ImportSiteFields } from "./import-site-fields";

/**
 * Import from a website (§12.7): an agent session reads the site and its child pages in its
 * browser and proposes context documents. They arrive as drafts to review on this page; nothing
 * reaches the library, or any other agent, until a person approves it.
 */
export function ImportSiteDialog({ projectId }: { projectId: string }) {
  const client = useClient();
  const navigate = useNavigate();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ImportSiteDraft>(EMPTY_IMPORT);
  const dir = slugFromInput(form.folder);
  const request = ContextImportRequest.safeParse({
    url: form.url,
    maxPages: form.maxPages,
    maxDepth: form.maxDepth,
    ...(dir ? { dir } : {}),
    ...(form.notes.trim() ? { notes: form.notes } : {}),
  });
  const start = useMutation({
    mutationFn: () => {
      if (!request.success) throw new Error("Check the address and the limits");
      return client.context.importSite(projectId, request.data);
    },
    onSuccess: (res) => {
      const sessionId = res.sessionId;
      const action = sessionId
        ? {
            label: "Open session",
            onClick: () => void navigate({ to: "/sessions/$sessionId", params: { sessionId } }),
          }
        : undefined;
      if (res.status !== "started") {
        toast.info("An import of this site is already running", { action });
        return;
      }
      setOpen(false);
      setForm(EMPTY_IMPORT);
      toast.success("Import started", {
        description:
          "An agent is reading the site. Its drafts appear here under To review. If the site needs a sign-in, do it in the session's browser.",
        action,
        duration: 12_000,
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
            An agent reads the page and its child pages in its own browser and proposes one document
            per topic. You review every proposal before any agent sees it.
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
