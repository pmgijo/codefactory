import type {
  BriefIssuePreview,
  BriefView,
  BriefWorkItem,
  UpdateWorkItemRequest,
} from "@codefactory/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Eye, ListTree, Pencil, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useClient } from "@/lib/api";
import { requirementsKeys, ticketsLabel, useBriefChange } from "@/lib/requirements";
import { cn } from "@/lib/utils";
import { Pill } from "./requirement-card";

type Target = "github" | "jira";

function EditItem({
  item,
  onClose,
  onSave,
}: {
  item: BriefWorkItem;
  onClose: () => void;
  onSave: (req: UpdateWorkItemRequest) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description);
  const [acceptance, setAcceptance] = useState(item.acceptance.join("\n"));
  const [kind, setKind] = useState(item.kind);
  const [size, setSize] = useState(item.size);
  const select = "h-7 rounded-md border border-input bg-transparent px-2 text-[13px]";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {item.id}</DialogTitle>
          <DialogDescription>This is what the issue will say.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
          <div className="flex gap-2">
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
              className={select}
              aria-label="Kind"
            >
              <option value="epic">Epic</option>
              <option value="story">Story</option>
              <option value="task">Task</option>
            </select>
            <select
              value={size}
              onChange={(e) => setSize(e.target.value as typeof size)}
              className={select}
              aria-label="Size"
            >
              {(["S", "M", "L", "XL"] as const).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <Textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="h-40"
            aria-label="Description"
          />
          <div className="block space-y-1">
            <span className="text-2xs text-muted-foreground">
              Acceptance criteria, one per line
            </span>
            <Textarea
              value={acceptance}
              onChange={(e) => setAcceptance(e.target.value)}
              aria-label="Acceptance criteria"
              className="h-28"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!title.trim() || !description.trim()}
            onClick={() => {
              onSave({
                title: title.trim(),
                description: description.trim(),
                acceptance: acceptance
                  .split("\n")
                  .map((a) => a.trim())
                  .filter(Boolean),
                kind,
                size,
              });
              onClose();
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Exactly what will be sent; nothing is created until the person confirms here. */
function PreviewDialog({
  projectId,
  briefId,
  target,
  itemIds,
  previews,
  onClose,
}: {
  projectId: string;
  briefId: string;
  target: Target;
  itemIds: string[];
  previews: BriefIssuePreview[];
  onClose: () => void;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const result = await client.requirements.createIssues(projectId, briefId, {
        target,
        itemIds,
      });
      void queryClient.invalidateQueries({ queryKey: requirementsKeys.view(projectId, briefId) });
      if (result.created.length) {
        toast.success(`Created ${result.created.map((c) => c.key).join(", ")}`);
      }
      for (const f of result.failed) toast.error(`${f.itemId}: ${f.message}`);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const where = target === "jira" ? "Jira" : "GitHub";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {previews.length} {previews.length === 1 ? "issue" : "issues"} for {where}
          </DialogTitle>
          <DialogDescription>
            {target === "jira"
              ? "Check each one. Epics are created first, and stories go under their epic. Change an item with Edit before creating it."
              : "Check each one. Change an item with Edit before creating it."}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          {previews.map((p) => (
            <article
              key={p.itemId}
              className="rounded-lg border border-border p-3"
              data-testid={`preview-${p.itemId}`}
            >
              <header className="mb-1.5 flex items-center gap-2">
                <Pill className="bg-muted text-muted-foreground">{p.type}</Pill>
                <span className="text-[13px] font-medium">{p.title}</span>
                <span className="ml-auto font-mono text-3xs text-muted-foreground">{p.itemId}</span>
              </header>
              <pre className="text-2xs whitespace-pre-wrap text-foreground/85">{p.body}</pre>
            </article>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void create()}>
            <Send /> {busy ? "Creating…" : `Create in ${where}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The approved requirements broken into work, then raised as issues after a preview. */
export function WorkView({ projectId, view }: { projectId: string; view: BriefView }) {
  const client = useClient();
  const b = view.brief;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<BriefWorkItem | null>(null);
  const [preview, setPreview] = useState<{ target: Target; previews: BriefIssuePreview[] } | null>(
    null,
  );
  const breakdown = useBriefChange(
    projectId,
    b.id,
    () => client.requirements.breakdown(projectId, b.id),
    {
      success: "Asked the analyst for the work breakdown",
    },
  );
  const update = useBriefChange(
    projectId,
    b.id,
    ({ id, req }: { id: string; req: UpdateWorkItemRequest }) =>
      client.requirements.updateItem(projectId, b.id, id, req),
  );
  const remove = useBriefChange(projectId, b.id, (id: string) =>
    client.requirements.removeItem(projectId, b.id, id),
  );

  if (!b.approval) {
    return (
      <EmptyState icon={<ListTree />} title="Approve the requirements first">
        Once they're approved, the analyst turns them into {ticketsLabel(view)}: epics and stories
        for you to check, change and preview before anything is raised.
      </EmptyState>
    );
  }
  if (b.workItems.length === 0) {
    return (
      <EmptyState
        icon={<ListTree />}
        title={
          view.working ? "The analyst is proposing the tickets" : `Propose ${ticketsLabel(view)}`
        }
        action={
          !view.working && (
            <Button onClick={() => breakdown.mutate(undefined)} disabled={breakdown.isPending}>
              <ListTree /> Propose {ticketsLabel(view)}
            </Button>
          )
        }
      >
        Epics and stories from the approved requirements, each sized to finish in a few days, with
        what to change in this codebase and its acceptance criteria. You preview each ticket before
        it's raised.
      </EmptyState>
    );
  }
  const raisable = b.workItems.filter((w) => w.issues.length === 0);
  const chosen = [...selected].filter((id) => raisable.some((w) => w.id === id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const openPreview = async (target: Target) => {
    try {
      const previews = await client.requirements.previewIssues(projectId, b.id, {
        target,
        itemIds: chosen,
      });
      setPreview({ target, previews });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  const byParent = (parent: string | undefined) => b.workItems.filter((w) => w.parentId === parent);
  const roots = b.workItems.filter(
    (w) => !w.parentId || !b.workItems.some((p) => p.id === w.parentId),
  );

  const row = (w: BriefWorkItem, depth: number) => (
    <li key={w.id}>
      <div
        className={cn(
          "flex items-start gap-2 rounded-lg border border-border bg-card p-3",
          depth && "ml-6",
        )}
      >
        <input
          type="checkbox"
          className="mt-1"
          disabled={w.issues.length > 0}
          checked={w.issues.length === 0 && selected.has(w.id)}
          onChange={() => toggle(w.id)}
          aria-label={`Choose ${w.id}`}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-2xs text-muted-foreground">{w.id}</span>
            <Pill className="bg-muted text-muted-foreground">{w.kind}</Pill>
            <span className="text-[13px] font-medium">{w.title}</span>
            <Pill className="bg-muted text-muted-foreground">{w.size}</Pill>
            <span className="text-3xs text-muted-foreground">{w.requirementIds.join(", ")}</span>
            {w.dependsOn.length > 0 && (
              <span className="text-3xs text-muted-foreground">after {w.dependsOn.join(", ")}</span>
            )}
          </div>
          <p className="mt-1 line-clamp-3 text-2xs whitespace-pre-line text-muted-foreground">
            {w.description}
          </p>
          {w.issues.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-2">
              {w.issues.map((i) => (
                <a
                  key={i.key}
                  href={i.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-2xs text-primary hover:underline"
                >
                  {i.key} <ExternalLink className="size-3" />
                </a>
              ))}
            </div>
          )}
        </div>
        {w.issues.length === 0 && (
          <div className="flex shrink-0 gap-0.5">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Edit ${w.id}`}
              onClick={() => setEditing(w)}
            >
              <Pencil />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Remove ${w.id}`}
              onClick={() => remove.mutate(w.id)}
            >
              <Trash2 />
            </Button>
          </div>
        )}
      </div>
      {byParent(w.id).length > 0 && (
        <ul className="mt-1.5 space-y-1.5">{byParent(w.id).map((c) => row(c, depth + 1))}</ul>
      )}
    </li>
  );

  return (
    <div className="space-y-4" data-testid="work-view">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
        <span className="min-w-0 flex-1 text-[13px] text-muted-foreground">
          {chosen.length ? `${chosen.length} chosen` : "Choose the tickets to raise"} · nothing is
          sent before you see it
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setSelected(new Set(raisable.map((w) => w.id)))}
        >
          Choose all
        </Button>
        {view.targets.github && (
          <Button
            size="sm"
            variant="outline"
            disabled={!chosen.length}
            onClick={() => void openPreview("github")}
          >
            <Eye /> Preview GitHub issues
          </Button>
        )}
        <Button
          size="sm"
          disabled={!chosen.length || !view.targets.jira}
          title={view.targets.jira ? undefined : "Link this project to Jira in its settings"}
          onClick={() => void openPreview("jira")}
        >
          <Eye /> Preview Jira tickets
        </Button>
      </div>
      <ul className="space-y-1.5">{roots.map((w) => row(w, 0))}</ul>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => breakdown.mutate(undefined)}
        disabled={view.working}
      >
        <ListTree /> Propose again
      </Button>
      {editing && (
        <EditItem
          item={editing}
          onClose={() => setEditing(null)}
          onSave={(req) => update.mutate({ id: editing.id, req })}
        />
      )}
      {preview && (
        <PreviewDialog
          projectId={projectId}
          briefId={b.id}
          target={preview.target}
          itemIds={chosen}
          previews={preview.previews}
          onClose={() => {
            setPreview(null);
            setSelected(new Set());
          }}
        />
      )}
    </div>
  );
}
