import { ContextSlug } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/automations/form-bits";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { contextKeys, slugFromInput } from "@/lib/context";

const terms = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/**
 * Add a context document (§12.7): where it lives, what it is called, the words that bring it
 * into a brief and its text, pasted in. It opens in the editor afterwards for everything else.
 */
export function NewContextDocDialog({
  projectId,
  dir,
  onCreated,
}: {
  projectId: string;
  dir: string;
  onCreated: (slug: string) => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [title, setTitle] = useState("");
  const [keywords, setKeywords] = useState("");
  const [body, setBody] = useState("");
  const slug = slugFromInput(path);
  const slugOk = ContextSlug.safeParse(slug).success;
  const create = useMutation({
    mutationFn: () =>
      client.context.create(projectId, {
        slug,
        meta: { title: title.trim(), keywords: terms(keywords) },
        body,
      }),
    onSuccess: (res) => {
      toast.success("Document added", {
        description: `${dir}/${res.doc.slug}.md: commit it to share it`,
      });
      void queryClient.invalidateQueries({ queryKey: contextKeys.all });
      setOpen(false);
      setPath("");
      setTitle("");
      setKeywords("");
      setBody("");
      onCreated(res.doc.slug);
    },
    onError: (e) => toast.error("Couldn't add the document", { description: e.message }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Add document
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a context document</DialogTitle>
          <DialogDescription>
            A policy, an architecture note or a domain rule your agents should work to. It is saved
            as a Markdown file in the project; commit it so every worktree has it.
          </DialogDescription>
        </DialogHeader>
        <form
          id={`${id}-form`}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (slugOk && title.trim()) create.mutate();
          }}
        >
          <Field
            label="Path"
            htmlFor={`${id}-path`}
            help={
              path && !slugOk ? (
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
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder="regulatory/aml-kyc/cdd-requirements"
              className="font-mono"
              autoFocus
            />
          </Field>
          <Field label="Title" htmlFor={`${id}-title`}>
            <Input
              id={`${id}-title`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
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
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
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
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={10}
              className="max-h-[40dvh] font-mono text-[12px]"
              placeholder="Paste the document here."
            />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={`${id}-form`}
            disabled={!slugOk || !title.trim() || create.isPending}
          >
            {create.isPending ? "Adding…" : "Add document"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
