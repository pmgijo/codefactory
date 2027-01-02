import type { AddBriefSourceRequest, BriefSourceKind } from "@codefactory/contracts";
import { FileText, Globe, Mail, MessagesSquare, Mic, NotebookPen, Ticket } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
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
import { cn } from "@/lib/utils";
import { SignInLine } from "./sign-in-status";
import { TeamsMeetingPicker, type TeamsPick, teamsPickReady } from "./teams-source";

export const ICONS: Record<BriefSourceKind, ReactNode> = {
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

export type SourceMode = "text" | "file" | "link" | "teams" | "confluence" | "sharepoint";

const MODE_LABEL: Record<SourceMode, string> = {
  text: "pasted text",
  file: "a file",
  link: "a link",
  teams: "Teams",
  confluence: "Confluence",
  sharepoint: "SharePoint",
};
type Mode = SourceMode;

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

/**
 * Add a source the way Requirements reads one (§12.9): pasted text, a file, a public link, or a
 * Teams meeting or chat. `onAdd` sends the request (to a brief, or to Product Studio); the dialog
 * closes once it succeeds.
 */
export function AddSourceDialog({
  open,
  onOpenChange,
  onAdd,
  mode: startMode = "text",
  variant = "dialog",
  description = "Anything that says what's needed: a Teams meeting or chat, a transcript, a chat, an email, a document or a page. Secret-looking values are masked, and the text stays on this computer.",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (req: AddBriefSourceRequest) => Promise<unknown>;
  /** The tab it opens on: Paste, File, Link, Teams, Confluence or SharePoint. */
  mode?: SourceMode;
  /**
   * `inline`: the chosen input alone, in the page (no dialog and no tabs), shown while `open`;
   * `dialog` (the default): a dialog with a tab for each way.
   */
  variant?: "dialog" | "inline";
  description?: string;
  /** More fields to fill in before adding, shown last. */
  children?: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<Mode>(startMode);
  useEffect(() => {
    if (open) setMode(startMode);
  }, [open, startMode]);
  const [kind, setKind] = useState<Exclude<BriefSourceKind, "link" | "jira">>("transcript");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [teams, setTeams] = useState<TeamsPick | null>(null);
  const [chatRange, setChatRange] = useState<"all" | "days">("all");
  const [chatDays, setChatDays] = useState("");
  const reset = () => {
    setTitle("");
    setText("");
    setUrl("");
    setFile(null);
    setTeams(null);
    setChatRange("all");
    setChatDays("");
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
    } else if (mode === "teams" && teamsPickReady(teams)) {
      const named = title.trim() ? { title: title.trim() } : {};
      req =
        teams.from === "teams"
          ? { from: "teams", joinUrl: teams.joinUrl.trim(), ...named }
          : {
              from: "teams_chat",
              chatId: teams.chatId,
              ...named,
              ...(chatRange === "days" ? { lastDays: Number(chatDays) } : {}),
            };
    } else
      req = {
        from: mode === "confluence" || mode === "sharepoint" ? mode : "link",
        url: url.trim(),
        ...(title.trim() ? { title: title.trim() } : {}),
      };
    setPending(true);
    try {
      await onAdd(req);
    } finally {
      setPending(false);
    }
    reset();
    onOpenChange(false);
  };
  const ready =
    (mode === "text" && title.trim() && text.trim()) ||
    (mode === "file" && file) ||
    ((mode === "link" || mode === "confluence" || mode === "sharepoint") &&
      /^https?:\/\//.test(url.trim())) ||
    (mode === "teams" &&
      teamsPickReady(teams) &&
      (teams.from !== "teams_chat" ||
        chatRange === "all" ||
        (/^\d+$/.test(chatDays) && Number(chatDays) >= 1 && Number(chatDays) <= 36_500)));

  const tabs = (
    <div className="flex min-w-0 gap-1 rounded-lg bg-muted p-0.5 text-[13px]" role="tablist">
      {(
        [
          ["text", "Paste"],
          ["file", "File"],
          ["link", "Link"],
          ["teams", "Teams"],
          ["confluence", "Confluence"],
          ["sharepoint", "SharePoint"],
        ] as const
      ).map(([m, label]) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={mode === m}
          onClick={() => {
            setMode(m);
            setUrl("");
          }}
          className={cn(
            "min-w-0 flex-1 rounded-md px-2 py-1 text-muted-foreground",
            mode === m && "bg-background font-medium text-foreground shadow-xs",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const fields = (
    <div className="min-w-0 space-y-3 text-[13px]">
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
            className="max-w-full"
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
      {mode === "teams" && (
        <>
          <TeamsMeetingPicker
            pick={teams}
            onPick={(next, name) => {
              setTeams(next);
              if (name) setTitle(name);
            }}
          />
          {teams?.from === "teams_chat" && (
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-2xs text-muted-foreground">Chat message range</span>
                <select
                  className={SELECT}
                  value={chatRange}
                  onChange={(e) => setChatRange(e.target.value === "days" ? "days" : "all")}
                >
                  <option value="all">All available messages</option>
                  <option value="days">Last number of days</option>
                </select>
              </label>
              {chatRange === "days" && (
                <div className="space-y-1">
                  <label htmlFor="teams-chat-days" className="text-2xs text-muted-foreground">
                    Number of days
                  </label>
                  <Input
                    id="teams-chat-days"
                    type="number"
                    min={1}
                    max={36500}
                    step={1}
                    value={chatDays}
                    onChange={(e) => setChatDays(e.target.value)}
                    aria-describedby="teams-chat-days-help"
                  />
                  <span id="teams-chat-days-help" className="block text-2xs text-muted-foreground">
                    Enter a whole number from 1 to 36,500. Each day is 24 hours.
                  </span>
                </div>
              )}
              <p className="text-2xs text-muted-foreground">
                The range is applied to the latest 2,000 messages at most.
              </p>
            </div>
          )}
        </>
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
            CodeFactory reads public pages itself. For an intranet page or one that needs a sign-in,
            open it, copy its text and use Paste with the link.
          </p>
        </>
      )}
      {(mode === "confluence" || mode === "sharepoint") && (
        <>
          <SignInLine kind={mode} />
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={
              mode === "confluence"
                ? "https://yourcompany.atlassian.net/wiki/spaces/…/pages/123456/…"
                : "https://yourcompany.sharepoint.com/…"
            }
            aria-label={mode === "confluence" ? "Confluence page" : "SharePoint link"}
          />
          <p className="text-2xs text-muted-foreground">
            {mode === "confluence"
              ? "A Confluence page, read through your Atlassian sign-in (the one Jira uses)."
              : "A SharePoint or OneDrive file (Word, text, HTML) or folder, read through your Microsoft sign-in (the one Teams uses). Your organisation may need to allow reading files."}
          </p>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (optional)"
            aria-label="Title"
          />
        </>
      )}
    </div>
  );
  const buttons = (
    <>
      <Button variant="outline" onClick={() => onOpenChange(false)}>
        Cancel
      </Button>
      <Button disabled={!ready || pending} onClick={() => void submit().catch(() => undefined)}>
        {pending ? "Reading…" : "Add source"}
      </Button>
    </>
  );
  if (variant === "inline") {
    if (!open) return null;
    return (
      <section
        aria-label={`Add from ${MODE_LABEL[mode]}`}
        className="space-y-3 border-b border-border px-5 py-3"
        data-testid="add-source-inline"
      >
        <header className="space-y-0.5">
          <h3 className="text-[13px] font-medium">Add from {MODE_LABEL[mode]}</h3>
          <p className="text-2xs text-muted-foreground">{description}</p>
        </header>
        {fields}
        {children}
        <div className="flex gap-1.5">{buttons}</div>
      </section>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-xl">
        <DialogHeader className="min-w-0 pr-8">
          <DialogTitle>Add a source</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {tabs}
        {fields}
        <DialogFooter>{buttons}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
