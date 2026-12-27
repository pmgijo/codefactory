import type {
  AddBriefSourceRequest,
  AddStudioSourceRequest,
  BriefSourceKind,
  StudioScan,
  StudioSource,
  StudioSourceKind,
  StudioView,
} from "@codefactory/contracts";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  CircleCheck,
  CircleX,
  File,
  Folder,
  Globe,
  History,
  Loader2,
  MessagesSquare,
  Radar,
  Share2,
  StickyNote,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/common/bits";
import { AddSourceDialog, type SourceMode } from "@/components/requirements/add-source-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { LegacyModules } from "./legacy-modules";
import { StudioHeader } from "./studio-header";

const KIND_ICON: Record<StudioSourceKind, typeof File> = {
  file: File,
  folder: Folder,
  note: StickyNote,
  read: MessagesSquare,
  legacy: History,
};
const KIND_LABEL: Record<StudioSourceKind, string> = {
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

const time = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** Add a file or folder from the project, or paste a note (a policy clause, an SOP). */
type AddKind = Exclude<StudioSourceKind, "read">;

function AddSource({
  projectId,
  start,
  onDone,
}: {
  projectId: string;
  start: AddKind;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<AddKind>(start);
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const [text, setText] = useState("");
  const add = useStudioAction(projectId, (c, id, req: AddStudioSourceRequest) =>
    c.studio.addSource(id, req),
  );
  const ready = title.trim() && (kind === "note" ? text.trim() : path.trim());
  return (
    <form
      className="space-y-2 border-b border-border px-5 py-3"
      data-testid="studio-add-source"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        add.mutate(
          { kind, title: title.trim(), path: path.trim(), text: text.trim() },
          { onSuccess: onDone },
        );
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <fieldset className="m-0 flex rounded-md border border-input p-0.5" aria-label="Kind">
          {(["file", "folder", "note", "legacy"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={cn(
                "h-6 rounded-[4px] px-2 text-xs text-muted-foreground",
                kind === k && "bg-accent font-medium text-foreground",
              )}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </fieldset>
        <Input
          aria-label="Title"
          placeholder={
            kind === "note" ? "Title, such as Broker FAQ" : "Title, such as Credit policy"
          }
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-56"
        />
        {kind !== "note" && (
          <Input
            aria-label="Path"
            placeholder={
              kind === "file"
                ? "docs/credit-policy.md"
                : kind === "legacy"
                  ? "/home/me/code/old-loans-app or https://github.com/org/old-loans"
                  : "docs/sops"
            }
            value={path}
            onChange={(e) => setPath(e.target.value)}
            className="w-72 font-mono text-xs"
          />
        )}
      </div>
      {kind === "note" && (
        <Textarea
          aria-label="Note"
          placeholder="Paste the clause, SOP or notes the scan should read"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          className="text-xs"
        />
      )}
      <p className="text-2xs text-muted-foreground">
        {kind === "note"
          ? "The scan reads the note as written."
          : kind === "legacy"
            ? "The legacy app: a folder in the project, another checkout on this computer, or a GitHub repository link (cloned once into Code Factory's data folder with your git sign-in). Its modules are scanned one at a time into features, business rules and contracts."
            : "A path inside the project folder. Folders are read for Markdown, text, CSV, JSON, YAML and HTML files."}
      </p>
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={!ready || add.isPending}>
          Add source
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SourceRow({ projectId, source }: { projectId: string; source: StudioSource }) {
  const remove = useStudioAction(projectId, (c, id, s: string) => c.studio.removeSource(id, s));
  const Icon = KIND_ICON[source.kind];
  return (
    <li className="group flex h-9 items-center gap-2.5 border-b border-border px-5 text-[13px]">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate font-medium">{source.title}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
        {sourceDetail(source)}
      </span>
      <span className="shrink-0 text-2xs text-muted-foreground">{kindLabel(source)}</span>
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

function ScanRow({ scan }: { scan: StudioScan }) {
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

const TAB =
  "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

/**
 * Product Studio's Sources: what scans read beside the code (files and folders in the project,
 * pasted notes, and meetings, chats, mail, documents and links read as Requirements reads them),
 * the Run scan button, and the Scans history.
 */
export function SourcesPage({
  projectId,
  view,
  tab,
}: {
  projectId: string;
  view: StudioView;
  tab: "sources" | "scans";
}) {
  const { sources, scans } = view.doc;
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [reading, setReading] = useState<SourceMode | null>(null);
  const [focus, setFocus] = useState("");
  const read = useStudioAction(
    projectId,
    (c, id, req: AddBriefSourceRequest) => c.studio.addReadSource(id, req),
    { success: "Source added" },
  );
  const running = scans.some((s) => s.status === "running");
  const run = useStudioAction(projectId, (c, id, f: string) => c.studio.runScan(id, f));
  const params = { projectId };
  return (
    <>
      <StudioHeader title={tab === "scans" ? "Scans" : "Sources"}>
        <Input
          aria-label="Scan focus"
          placeholder="Focus (optional), such as Valuation"
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          className="h-7 w-56 text-xs"
        />
        <Button
          size="sm"
          disabled={running || run.isPending}
          onClick={() => run.mutate(focus.trim(), { onSuccess: () => setFocus("") })}
        >
          {running ? <Loader2 className="animate-spin" /> : <Radar />} Run scan
        </Button>
      </StudioHeader>
      <div className="flex items-center gap-1 border-b border-border px-4 py-1">
        <Link
          to="/projects/$projectId/studio"
          params={params}
          search={{ page: "sources" }}
          className={cn(TAB, tab === "sources" && "bg-accent font-medium text-foreground")}
        >
          Sources <span className="ml-1.5 text-2xs text-muted-foreground">{sources.length}</span>
        </Link>
        <Link
          to="/projects/$projectId/studio"
          params={params}
          search={{ page: "scans" }}
          className={cn(TAB, tab === "scans" && "bg-accent font-medium text-foreground")}
        >
          Scans <span className="ml-1.5 text-2xs text-muted-foreground">{scans.length}</span>
        </Link>
      </div>
      {tab === "sources" && (
        <div
          className="flex flex-wrap items-center gap-1 border-b border-border px-4 py-1.5"
          data-testid="studio-source-kinds"
        >
          <span className="mr-1 text-2xs text-muted-foreground">Add</span>
          <Button
            size="sm"
            variant={reading === "text" ? "secondary" : "outline"}
            aria-pressed={reading === "text"}
            onClick={() => {
              setAdding(null);
              setReading("text");
            }}
          >
            <StickyNote /> Paste
          </Button>
          <Button
            size="sm"
            variant={reading === "file" ? "secondary" : "outline"}
            aria-pressed={reading === "file"}
            onClick={() => {
              setAdding(null);
              setReading("file");
            }}
          >
            <Upload /> File
          </Button>
          <Button
            size="sm"
            variant={reading === "link" ? "secondary" : "outline"}
            aria-pressed={reading === "link"}
            onClick={() => {
              setAdding(null);
              setReading("link");
            }}
          >
            <Globe /> Link
          </Button>
          <Button
            size="sm"
            variant={reading === "teams" ? "secondary" : "outline"}
            aria-pressed={reading === "teams"}
            onClick={() => {
              setAdding(null);
              setReading("teams");
            }}
          >
            <Users /> Teams
          </Button>
          <Button
            size="sm"
            variant={reading === "confluence" ? "secondary" : "outline"}
            aria-pressed={reading === "confluence"}
            onClick={() => {
              setAdding(null);
              setReading("confluence");
            }}
          >
            <BookOpen /> Confluence
          </Button>
          <Button
            size="sm"
            variant={reading === "sharepoint" ? "secondary" : "outline"}
            aria-pressed={reading === "sharepoint"}
            onClick={() => {
              setAdding(null);
              setReading("sharepoint");
            }}
          >
            <Share2 /> SharePoint
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setReading(null);
              setAdding("file");
            }}
          >
            <Folder /> Project file, folder or note
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setReading(null);
              setAdding("legacy");
            }}
          >
            <History /> Legacy app (folder or GitHub)
          </Button>
        </div>
      )}
      {tab === "sources" && reading && (
        <AddSourceDialog
          key={reading}
          open
          variant="inline"
          mode={reading}
          onOpenChange={(o) => !o && setReading(null)}
          onAdd={(req) => read.mutateAsync(req)}
          description="What people said they need: a Teams meeting or chat, a transcript, a chat, an email, a document or a page. Secret-looking values are masked, and the text stays on this computer."
        />
      )}
      {tab === "sources" && (
        <>
          {adding && (
            <AddSource
              key={adding}
              projectId={projectId}
              start={adding}
              onDone={() => setAdding(null)}
            />
          )}
          <LegacyModules projectId={projectId} view={view} />
          {sources.length > 0 ? (
            <ul data-testid="studio-sources">
              {sources.map((s) => (
                <SourceRow key={s.id} projectId={projectId} source={s} />
              ))}
            </ul>
          ) : (
            !adding && (
              <EmptyState icon={<Folder />} title="No sources yet" className="flex-1">
                Scans always read the code. Add the policies, SOPs and docs the product has to
                follow, and the meetings, chats and mail where people said what they need, so the
                backlog can point to them.
              </EmptyState>
            )
          )}
        </>
      )}
      {tab === "scans" &&
        (scans.length > 0 ? (
          <ul data-testid="studio-scans">
            {scans.map((s) => (
              <ScanRow key={s.id} scan={s} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<Radar />} title="No scans yet" className="flex-1">
            Run scan reads the vision file, your sources and the code, and proposes the backlog.
          </EmptyState>
        ))}
    </>
  );
}
