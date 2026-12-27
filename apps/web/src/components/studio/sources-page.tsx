import type {
  AddBriefSourceRequest,
  AddStudioSourceRequest,
  StudioSourceKind,
  StudioView,
} from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState } from "react";
import { AddSourceDialog } from "@/components/requirements/add-source-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useStudioAction } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { EvidenceList } from "./evidence-list";
import { LegacyModules } from "./legacy-modules";
import { StudioSidePanel } from "./side-panel";
import { AddSourceMenu, SourceCards, type SourceOptionKey, sourceOption } from "./source-options";
import { KIND_LABEL, SourceRow } from "./source-rows";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { SynthesizeButton } from "./synth-bits";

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
      className="space-y-2 px-5 py-3"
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
          placeholder="Paste the clause, SOP or notes Studio should read"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          className="text-xs"
        />
      )}
      <p className="text-2xs text-muted-foreground">
        {kind === "note"
          ? "Studio reads the note into evidence as written."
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

const TAB =
  "flex h-7 items-center rounded-[5px] px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground";

/**
 * Product Studio's Sources: the list of what Studio reads beside the code, one Add source menu
 * (each way opens its form in a side panel, never a dialog), and the Evidence each source was read
 * into. Synthesize turns the evidence into the map. With no sources yet, the ways to add one show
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
  const { sources } = view.doc;
  const [picked, setPicked] = useState<SourceOptionKey | null>(null);
  const read = useStudioAction(
    projectId,
    (c, id, req: AddBriefSourceRequest) => c.studio.addReadSource(id, req),
    { success: "Source added. It's being read into evidence." },
  );
  const navigate = useNavigate();
  const params = { projectId };
  const pick = (key: SourceOptionKey) => {
    setPicked(key);
    if (tab !== "sources") {
      void navigate({ to: "/projects/$projectId/studio", params, search: { page: "sources" } });
    }
  };
  const option = picked ? sourceOption(picked) : null;
  return (
    <>
      <StudioHeader title={tab === "evidence" ? "Evidence" : "Sources"}>
        <AddSourceMenu onPick={pick} />
        <SynthesizeButton projectId={projectId} view={view} />
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page={tab} />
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
          search={{ page: "evidence" }}
          className={cn(TAB, tab === "evidence" && "bg-accent font-medium text-foreground")}
        >
          Evidence{" "}
          <span className="ml-1.5 text-2xs text-muted-foreground">{view.doc.evidence.length}</span>
        </Link>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto scroll-thin">
          {tab === "sources" &&
            (sources.length === 0 ? (
              <SourceCards onPick={pick} />
            ) : (
              <>
                <LegacyModules projectId={projectId} view={view} />
                <ul data-testid="studio-sources">
                  {sources.map((s) => (
                    <SourceRow key={s.id} projectId={projectId} source={s} />
                  ))}
                </ul>
              </>
            ))}
          {tab === "evidence" && <EvidenceList projectId={projectId} view={view} />}
        </div>
        {tab === "sources" && picked && option && (
          <StudioSidePanel label={option.label} testId="studio-source-panel">
            <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
              <option.icon className="size-3.5 text-muted-foreground" />
              <h3 className="min-w-0 flex-1 truncate text-[13px] font-medium">{option.label}</h3>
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
                  onAdd={(req) => read.mutateAsync(req)}
                  description={option.hint}
                />
              )}
            </div>
          </StudioSidePanel>
        )}
      </div>
    </>
  );
}
