import type { AddBriefSourceRequest, BriefSourceKind, BriefView } from "@codefactory/contracts";
import { useQuery } from "@tanstack/react-query";
import {
  FileText,
  Globe,
  Mail,
  MessagesSquare,
  Mic,
  NotebookPen,
  Plus,
  Ticket,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { SectionLabel } from "@/components/common/bits";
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
import { requirementsKeys, useBriefChange } from "@/lib/requirements";
import { cn } from "@/lib/utils";

const ICONS: Record<BriefSourceKind, ReactNode> = {
  transcript: <Mic />,
  chat: <MessagesSquare />,
  email: <Mail />,
  document: <FileText />,
  notes: <NotebookPen />,
  link: <Globe />,
  jira: <Ticket />,
};

const KINDS: { value: Exclude<BriefSourceKind, "link" | "jira">; label: string }[] = [
  { value: "transcript", label: "Meeting transcript" },
  { value: "chat", label: "Chat (Teams, Slack)" },
  { value: "email", label: "Email thread" },
  { value: "document", label: "Document" },
  { value: "notes", label: "My notes" },
];

type Mode = "text" | "file" | "link" | "jira";

const SELECT =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Kind of a file from its name, for the default choice. */
function kindOfFile(name: string): Exclude<BriefSourceKind, "link" | "jira"> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "vtt" || ext === "srt") return "transcript";
  if (ext === "eml") return "email";
  return "document";
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function AddSourceDialog({
  open,
  onOpenChange,
  projectId,
  briefId,
  jira,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  briefId: string;
  jira: string | null;
}) {
  const client = useClient();
  const [mode, setMode] = useState<Mode>("text");
  const [kind, setKind] = useState<Exclude<BriefSourceKind, "link" | "jira">>("transcript");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const add = useBriefChange(
    projectId,
    briefId,
    (req: AddBriefSourceRequest) => client.requirements.addSource(projectId, briefId, req),
    { success: "Source added" },
  );
  const reset = () => {
    setTitle("");
    setText("");
    setUrl("");
    setKey("");
    setFile(null);
  };
  const submit = async () => {
    let req: AddBriefSourceRequest;
    if (mode === "text")
      req = {
        from: "text",
        kind,
        title: title.trim(),
        text,
        ...(url.trim() ? { url: url.trim() } : {}),
      };
    else if (mode === "file" && file) {
      req = {
        from: "file",
        kind,
        title: title.trim() || file.name,
        name: file.name,
        base64: await toBase64(file),
      };
    } else if (mode === "link")
      req = { from: "link", url: url.trim(), ...(title.trim() ? { title: title.trim() } : {}) };
    else req = { from: "jira", key: key.trim().toUpperCase() };
    await add.mutateAsync(req);
    reset();
    onOpenChange(false);
  };
  const ready =
    (mode === "text" && title.trim() && text.trim()) ||
    (mode === "file" && file) ||
    (mode === "link" && /^https?:\/\//.test(url.trim())) ||
    (mode === "jira" && key.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a source</DialogTitle>
          <DialogDescription>
            Anything that says what's needed: a transcript, a chat, an email, a document, a page or
            a Jira issue. Secret-looking values are masked, and the text stays on this computer.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-1 rounded-lg bg-muted p-0.5 text-[13px]" role="tablist">
          {(
            [
              ["text", "Paste"],
              ["file", "File"],
              ["link", "Link"],
              ["jira", "Jira issue"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "flex-1 rounded-md px-2 py-1 text-muted-foreground",
                mode === m && "bg-background font-medium text-foreground shadow-xs",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="space-y-3 text-[13px]">
          {(mode === "text" || mode === "file") && (
            <label className="block space-y-1">
              <span className="text-2xs text-muted-foreground">What it is</span>
              <select
                className={SELECT}
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                {KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {mode !== "jira" && (
            <div className="block space-y-1">
              <span className="text-2xs text-muted-foreground">
                Title{mode !== "text" && " (optional)"}
              </span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Top-up workshop, 3 Dec"
                aria-label="Title"
              />
            </div>
          )}
          {mode === "text" && (
            <>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Paste the transcript, chat or text here"
                className="h-48 font-mono text-xs"
                aria-label="Text"
              />
              <div className="block space-y-1">
                <span className="text-2xs text-muted-foreground">
                  Where it's from (optional): an intranet page's address, for citations
                </span>
                <Input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  aria-label="Where it's from"
                  placeholder="https://confluence.example.com/…"
                />
              </div>
            </>
          )}
          {mode === "file" && (
            <div className="space-y-1">
              <input
                type="file"
                accept=".docx,.vtt,.srt,.txt,.md,.html,.htm,.eml,.csv,.json"
                aria-label="File"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  if (f) setKind(kindOfFile(f.name));
                }}
              />
              <p className="text-2xs text-muted-foreground">
                Word (.docx), Teams captions (.vtt, .srt), text, Markdown, HTML or email (.eml).
              </p>
            </div>
          )}
          {mode === "link" && (
            <>
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://…"
                aria-label="Link"
              />
              <p className="text-2xs text-muted-foreground">
                CodeFactory reads public pages itself. For an intranet page or one that needs a
                sign-in, open it, copy its text and use Paste with the link.
              </p>
            </>
          )}
          {mode === "jira" &&
            (jira ? (
              <>
                <Input
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="HL-42"
                  aria-label="Jira issue key"
                />
                <p className="text-2xs text-muted-foreground">
                  Read from {jira} with your Atlassian sign-in.
                </p>
              </>
            ) : (
              <p className="text-2xs text-muted-foreground">
                Link this project to Jira in its settings to add issues by key, or paste the issue's
                text.
              </p>
            ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!ready || add.isPending}
            onClick={() => void submit().catch(() => undefined)}
          >
            {add.isPending ? "Reading…" : "Add source"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SourcePreview({
  projectId,
  briefId,
  sourceId,
  title,
  onClose,
}: {
  projectId: string;
  briefId: string;
  sourceId: string;
  title: string;
  onClose: () => void;
}) {
  const client = useClient();
  const { data } = useQuery({
    queryKey: requirementsKeys.source(projectId, briefId, sourceId),
    queryFn: () => client.requirements.sourceText(projectId, briefId, sourceId),
  });
  const text = data?.text ?? null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {sourceId} · {title}
          </DialogTitle>
        </DialogHeader>
        <pre className="max-h-[60vh] overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
          {text ?? "Loading…"}
        </pre>
      </DialogContent>
    </Dialog>
  );
}

/** The brief's sources: what the analyst reads and cites. */
export function SourcesPanel({ projectId, view }: { projectId: string; view: BriefView }) {
  const client = useClient();
  const b = view.brief;
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<{ id: string; title: string } | null>(null);
  const remove = useBriefChange(projectId, b.id, (id: string) =>
    client.requirements.removeSource(projectId, b.id, id),
  );
  return (
    <aside className="min-h-0 overflow-y-auto p-4" aria-label="Sources">
      <div className="mb-2 flex items-center justify-between">
        <SectionLabel>Sources</SectionLabel>
        <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
          <Plus /> Add
        </Button>
      </div>
      {b.sources.length === 0 && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full rounded-lg border border-dashed border-border p-4 text-left text-2xs text-muted-foreground hover:border-input hover:text-foreground"
        >
          Add the meeting's transcript, the chat, documents, links or Jira issues.
        </button>
      )}
      <ul className="space-y-0.5">
        {b.sources.map((s) => (
          <li
            key={s.id}
            className="group flex items-start gap-2 rounded-md px-1.5 py-1 hover:bg-muted/60"
          >
            <span className="mt-0.5 text-muted-foreground [&_svg]:size-3.5">{ICONS[s.kind]}</span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => setPreview({ id: s.id, title: s.title })}
            >
              <span className="block truncate text-[13px]">{s.title}</span>
              <span className="block text-3xs text-muted-foreground">
                {s.id} · {s.chars.toLocaleString()} chars
                {s.masked > 0 && ` · ${s.masked} masked`}
                {s.truncated && " · cut"}
              </span>
            </button>
            <Button
              size="icon-xs"
              variant="ghost"
              className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={`Remove ${s.title}`}
              onClick={() => remove.mutate(s.id)}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <AddSourceDialog
        open={adding}
        onOpenChange={setAdding}
        projectId={projectId}
        briefId={b.id}
        jira={view.targets.jira}
      />
      {preview && (
        <SourcePreview
          projectId={projectId}
          briefId={b.id}
          sourceId={preview.id}
          title={preview.title}
          onClose={() => setPreview(null)}
        />
      )}
    </aside>
  );
}
