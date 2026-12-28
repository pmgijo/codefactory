import type {
  AddBriefSourceRequest,
  AddStudioSourceRequest,
  StudioSourceKind,
  StudioSourcePurpose,
  StudioView,
} from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { FolderOpen, X } from "lucide-react";
import { useState } from "react";
import { AddSourceDialog } from "@/components/requirements/add-source-dialog";
import { FolderBrowser } from "@/components/setup/folder-browser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { EvidenceList, liveFindings } from "./evidence-list";
import { StudioSidePanel } from "./side-panel";
import { AddSourceMenu, SourceCards, type SourceOptionKey, sourceOption } from "./source-options";
import { PurposeFields } from "./source-purpose";
import { KIND_LABEL, SourceRow } from "./source-rows";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";

const NO_PURPOSE: StudioSourcePurpose = { use: "needs", useNote: "" };

type AddKind = Exclude<StudioSourceKind, "read" | "site">;

const SITE_HINT =
  "Its public pages are read, about a minute or two; nothing is signed in to or submitted.";
const CODE_HINT =
  "A repository link is copied once into CodeFactory's data folder with your git sign-in. The old app's code is only read, never changed.";

/** What the old app's form asks for: either way of giving it, or only the one still missing. */
const LIVE_APP = {
  either: {
    label: "Web address, folder or repository",
    example: "https://www.example.org, a folder, or a repository link",
    hint: `A website: its public pages are read, about a minute or two; nothing is signed in to or submitted. ${CODE_HINT}`,
    button: "Read the old app",
  },
  site: {
    label: "Web address",
    example: "https://www.example.org",
    hint: SITE_HINT,
    button: "Read the website",
  },
  code: {
    label: "Old app's code: repository link or folder",
    example: "https://github.com/owner/old-app, or a folder",
    hint: CODE_HINT,
    button: "Add the old code",
  },
};

export function AddSource({
  projectId,
  start,
  part,
  onDone,
  onAdded,
}: {
  projectId: string;
  start: AddKind;
  /** Only the old app's website or only its code, when the other is there already. */
  part?: "site" | "code";
  onDone: () => void;
  onAdded?: () => void;
}) {
  const [kind, setKind] = useState<AddKind>(start);
  const [title, setTitle] = useState("");
  const [path, setPath] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [text, setText] = useState("");
  const [purpose, setPurpose] = useState<StudioSourcePurpose>(NO_PURPOSE);
  const add = useStudioAction(projectId, (c, id, req: AddStudioSourceRequest) =>
    c.studio.addSource(id, req),
  );
  // The old app needs no name of its own.
  const name = title.trim() || (kind === "legacy" ? "Old app" : "");
  const ready = name && (kind === "note" ? text.trim() : path.trim());
  return (
    <>
      <form
        className="space-y-2 px-5 py-3"
        data-testid="studio-add-source"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          add.mutate(
            { kind, title: name, path: path.trim(), text: text.trim(), ...purpose },
            {
              onSuccess: () => {
                onAdded?.();
                onDone();
              },
            },
          );
        }}
      >
        {part && <p className="text-xs font-medium">{LIVE_APP[part].label}</p>}
        <div className="flex flex-wrap items-center gap-1.5">
          {start !== "legacy" && (
            <fieldset className="m-0 flex rounded-md border border-input p-0.5" aria-label="Kind">
              {(["file", "folder", "note"] as const).map((k) => (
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
          )}
          {kind !== "legacy" && (
            <Input
              aria-label="Title"
              placeholder={
                kind === "note" ? "Title, such as Team FAQ" : "Title, such as Security policy"
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-56"
            />
          )}
          {kind !== "note" && (
            <Input
              aria-label={kind === "legacy" ? LIVE_APP[part ?? "either"].label : "Path"}
              placeholder={
                kind === "file"
                  ? "docs/credit-policy.md"
                  : kind === "legacy"
                    ? LIVE_APP[part ?? "either"].example
                    : "docs/sops"
              }
              value={path}
              onChange={(e) => setPath(e.target.value)}
              className={cn("font-mono text-xs", kind === "legacy" ? "min-w-56 flex-1" : "w-72")}
            />
          )}
          {kind === "legacy" && part !== "site" && (
            <Button
              type="button"
              variant="outline"
              aria-expanded={browsing}
              onClick={() => setBrowsing(!browsing)}
            >
              <FolderOpen /> {browsing ? "Hide folders" : "Choose folder"}
            </Button>
          )}
        </div>
        {kind === "note" && (
          <Textarea
            aria-label="Note"
            placeholder="Paste the clause, SOP or notes Studio should read"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={4}
            className="text-xs"
          />
        )}
        <p className="text-2xs text-muted-foreground">
          {kind === "note"
            ? "Studio reads the note into findings as written."
            : kind === "legacy"
              ? LIVE_APP[part ?? "either"].hint
              : "A path inside the project folder. Folders are read for Markdown, text, CSV, JSON, YAML and HTML files."}
        </p>
        {kind !== "legacy" && <PurposeFields value={purpose} onChange={setPurpose} />}
        <div className="flex gap-1.5">
          <Button type="submit" size="sm" disabled={!ready || add.isPending}>
            {kind !== "legacy"
              ? "Add source"
              : add.isPending
                ? "Adding…"
                : LIVE_APP[part ?? "either"].button}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onDone}
            hidden={kind === "legacy" && !part}
          >
            Cancel
          </Button>
        </div>
      </form>
      {/* It has a form of its own, so it can't sit inside this one. */}
      {browsing && (
        <div className="px-5 pb-4" data-testid="studio-choose-folder">
          <FolderBrowser value={path || null} onChange={setPath} />
        </div>
      )}
    </>
  );
}

const TAB =
  "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

/**
 * Product Studio's Sources: the list of what Studio reads beside the code, one Add source menu
 * (each way opens its form in a side panel, never a dialog), and the Evidence each source was read
 * into. Synthesize, the next step, turns the evidence into the map. With no sources yet, the ways to add one show
 * as cards.
 */
export function SourcesPage({
  projectId,
  view,
  tab,
}: {
  projectId: string;
  view: StudioView;
  tab: "sources" | "evidence";
}) {
  // The old app lives in What exists, beside this app's own code.
  const sources = view.doc.sources.filter((s) => s.kind !== "legacy" && s.kind !== "site");
  const [picked, setPicked] = useState<SourceOptionKey | null>(null);
  const [purpose, setPurpose] = useState<StudioSourcePurpose>(NO_PURPOSE);
  const read = useStudioAction(
    projectId,
    (c, id, req: AddBriefSourceRequest & StudioSourcePurpose) => c.studio.addReadSource(id, req),
    { success: "Source added. It's being read into evidence." },
  );
  const navigate = useNavigate();
  const params = { projectId };
  const pick = (key: SourceOptionKey) => {
    setPicked(key);
    setPurpose(NO_PURPOSE);
    if (tab !== "sources") {
      void navigate({ to: "/projects/$projectId/studio", params, search: { page: "sources" } });
    }
  };
  const option = picked ? sourceOption(picked) : null;
  return (
    <>
      <StudioHeader
        projectId={projectId}
        view={view}
        page={tab}
        title={tab === "evidence" ? "Findings" : "Sources"}
      >
        <AddSourceMenu onPick={pick} />
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page={tab} />
      <div className="flex items-center gap-1 border-b border-border px-3 py-1">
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
          search={{ page: "evidence" }}
          className={cn(TAB, tab === "evidence" && "bg-accent font-medium text-foreground")}
        >
          Findings{" "}
          <span className="ml-1.5 text-2xs text-muted-foreground">{liveFindings(view).length}</span>
        </Link>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto scroll-thin">
          {tab === "sources" &&
            (sources.length === 0 ? (
              <SourceCards onPick={pick} />
            ) : (
              <ul data-testid="studio-sources">
                {sources.map((s) => (
                  <SourceRow key={s.id} projectId={projectId} source={s} />
                ))}
              </ul>
            ))}
          {tab === "evidence" && <EvidenceList projectId={projectId} view={view} />}
        </div>
        {tab === "sources" && picked && option && (
          <StudioSidePanel label={option.label} testId="studio-source-panel">
            <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
              <option.icon className="size-3.5 text-muted-foreground" />
              <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{option.label}</h3>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close"
                onClick={() => setPicked(null)}
              >
                <X />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
              {picked === "project" || picked === "legacy" ? (
                <AddSource
                  key={picked}
                  projectId={projectId}
                  start={picked === "legacy" ? "legacy" : "file"}
                  onDone={() => setPicked(null)}
                />
              ) : (
                <AddSourceDialog
                  key={picked}
                  open
                  variant="inline"
                  mode={picked}
                  onOpenChange={(o) => !o && setPicked(null)}
                  onAdd={(req) => read.mutateAsync({ ...req, ...purpose })}
                  description={option.hint}
                >
                  <PurposeFields value={purpose} onChange={setPurpose} />
                </AddSourceDialog>
              )}
            </div>
          </StudioSidePanel>
        )}
      </div>
    </>
  );
}
