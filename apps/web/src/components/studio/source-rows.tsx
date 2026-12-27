import type {
  BriefSourceKind,
  StudioScan,
  StudioSource,
  StudioSourceKind,
} from "@codefactory/contracts";
import {
  CircleCheck,
  CircleX,
  File,
  Folder,
  History,
  Loader2,
  MessagesSquare,
  StickyNote,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useStudioAction } from "@/lib/studio";

const KIND_ICON: Record<StudioSourceKind, typeof File> = {
  file: File,
  folder: Folder,
  note: StickyNote,
  read: MessagesSquare,
  legacy: History,
};
export const KIND_LABEL: Record<StudioSourceKind, string> = {
  file: "File",
  folder: "Folder",
  note: "Note",
  read: "Read",
  legacy: "Legacy app",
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
  return source.path;
}

export const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** Add a file or folder from the project, or paste a note (a policy clause, an SOP). */
export function SourceRow({
  projectId,
  source,
  scannedAt,
}: {
  projectId: string;
  source: StudioSource;
  /** When the last finished scan read it, or null when none has yet. */
  scannedAt: string | null;
}) {
  const remove = useStudioAction(projectId, (c, id, s: string) => c.studio.removeSource(id, s));
  const Icon = KIND_ICON[source.kind];
  return (
    <li className="group flex h-9 items-center gap-2.5 border-b border-border px-5 text-[13px]">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate font-medium">{source.title}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
        {sourceDetail(source)}
      </span>
      <span className="w-32 shrink-0 truncate text-2xs text-muted-foreground">
        {kindLabel(source)}
      </span>
      <span className="w-36 shrink-0 text-right text-2xs text-muted-foreground">
        {source.kind === "legacy"
          ? "Scanned by module"
          : scannedAt
            ? `Scanned ${time(scannedAt)}`
            : "Not scanned yet"}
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
    </li>
  );
}

export function ScanRow({ scan }: { scan: StudioScan }) {
  const icon =
    scan.status === "running" ? (
      <Loader2 className="size-3.5 animate-spin text-status-running" />
    ) : scan.status === "done" ? (
      <CircleCheck className="size-3.5 text-status-done" />
    ) : (
      <CircleX className="size-3.5 text-status-failed" />
    );
  const c = scan.counts;
  return (
    <li className="border-b border-border px-5 py-2.5">
      <div className="flex items-center gap-2.5 text-[13px]">
        {icon}
        <span className="font-medium">
          {scan.status === "running"
            ? "Scanning…"
            : scan.status === "done"
              ? "Scan finished"
              : "Scan failed"}
        </span>
        <span className="text-2xs text-muted-foreground">{time(scan.startedAt)}</span>
        {c && (
          <span className="ml-auto text-2xs text-muted-foreground tabular-nums">
            {c.domains} domains · {c.capabilities} capabilities · {c.epics} epics · {c.stories}{" "}
            stories
          </span>
        )}
      </div>
      {scan.status === "running" && scan.step && (
        <p className="mt-1 pl-6 text-xs text-muted-foreground" data-testid="studio-scan-step">
          {scan.step}
        </p>
      )}
      {scan.summary && <p className="mt-1 pl-6 text-xs text-muted-foreground">{scan.summary}</p>}
      {scan.error && <p className="mt-1 pl-6 text-xs text-status-failed">{scan.error}</p>}
      {scan.read.length > 0 && (
        <details className="mt-1 pl-6 text-2xs text-muted-foreground">
          <summary className="cursor-pointer select-none">What it read</summary>
          <ul className="mt-1 space-y-0.5">
            {scan.read.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
