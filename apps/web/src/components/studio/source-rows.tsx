import type { BriefSourceKind, StudioSource, StudioSourceKind } from "@codefactory/contracts";
import {
  File,
  Folder,
  Globe,
  History,
  Loader2,
  MessagesSquare,
  StickyNote,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { evidenceStatus } from "./evidence-list";
import { EditPurpose, useLabel } from "./source-purpose";
import { Elapsed } from "./work-progress";

const KIND_ICON: Record<StudioSourceKind, typeof File> = {
  file: File,
  folder: Folder,
  note: StickyNote,
  read: MessagesSquare,
  legacy: History,
  site: Globe,
};
export const KIND_LABEL: Record<StudioSourceKind, string> = {
  file: "File",
  folder: "Folder",
  note: "Note",
  read: "Read",
  legacy: "Old app",
  site: "Old app",
};
const READ_LABEL: Record<BriefSourceKind, string> = {
  transcript: "Transcript",
  chat: "Chat",
  email: "Email",
  document: "Document",
  notes: "Notes",
  link: "Link",
  jira: "Jira",
};

/** What a source row says on its right: its kind, and for a read source where it came from. */
function kindLabel(source: StudioSource): string {
  if (source.kind !== "read" || !source.readKind) return KIND_LABEL[source.kind];
  const from =
    source.origin === "teams"
      ? " · Teams"
      : source.origin === "confluence"
        ? " · Confluence"
        : source.origin === "sharepoint"
          ? " · SharePoint"
          : "";
  return `${READ_LABEL[source.readKind]}${from}`;
}

/** The middle of a source row: the path, or how much text it holds. */
function sourceDetail(source: StudioSource): string {
  if (source.kind === "note") return `${source.text.length.toLocaleString()} characters`;
  if (source.kind === "read") {
    return `${source.chars.toLocaleString()} characters${source.truncated ? ", cut short" : ""}${source.url ? ` · ${source.url}` : ""}`;
  }
  return source.kind === "site" ? (source.url ?? "") : source.path;
}

export const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** Add a file or folder from the project, or paste a note (a policy clause, an SOP). */
export function SourceRow({ projectId, source }: { projectId: string; source: StudioSource }) {
  const remove = useStudioAction(projectId, (c, id, s: string) => c.studio.removeSource(id, s));
  const [editing, setEditing] = useState(false);
  const Icon = KIND_ICON[source.kind];
  return (
    <li className="group border-b border-border px-5 text-xs">
      <div className="flex h-10 items-center gap-2.5">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-medium">{source.title}</span>
        <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
          {sourceDetail(source)}
        </span>
        <Button
          size="xs"
          variant="outline"
          title="Change what this source is used for"
          disabled={source.evidence?.status === "reading"}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {useLabel(source.use)}
        </Button>
        <span className="hidden w-28 shrink-0 truncate lg:block text-2xs text-muted-foreground">
          {kindLabel(source)}
        </span>
        <span
          className={cn(
            "flex w-40 shrink-0 items-center justify-end gap-1 text-right text-2xs",
            source.evidence?.status === "failed" ? "text-status-failed" : "text-muted-foreground",
          )}
          title={source.evidence?.error ?? undefined}
          data-testid="studio-source-evidence"
        >
          {source.evidence?.status === "reading" && <Loader2 className="size-3 animate-spin" />}
          {source.kind === "legacy" ? "Mapped by module" : evidenceStatus(source.evidence)}
          {source.evidence?.status === "reading" && <Elapsed since={source.evidence.at} />}
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={`Remove ${source.title}`}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
          onClick={() => remove.mutate(source.id)}
        >
          <Trash2 />
        </Button>
      </div>
      {editing ? (
        <EditPurpose projectId={projectId} source={source} onDone={() => setEditing(false)} />
      ) : (
        source.useNote && (
          <p className="-mt-1 pb-2 pl-6 text-2xs text-muted-foreground">“{source.useNote}”</p>
        )
      )}
    </li>
  );
}
