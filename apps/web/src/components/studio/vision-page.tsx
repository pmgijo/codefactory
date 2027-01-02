import { replaceGoal, type StudioView } from "@codefactory/contracts";
import { ArrowLeft, ChevronRight, MessagesSquare, Pencil, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { VisionEditor } from "@/components/factory/vision-editor";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useVision } from "@/lib/factory";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { cn } from "@/lib/utils";
import { GoalCheck, uncheckedGoals } from "./goal-check";
import { StartQuestion } from "./start-question";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { VisionRead, visionSections } from "./vision-read";
import { VisionTalk } from "./vision-talk";
import { Working } from "./work-progress";

/** The Markdown with every suggested goal put in place of the one it replaces. */
const replaceAll = (text: string, all: { goal: string; better: string[] }[]) =>
  all.reduce((t, a) => replaceGoal(t, a.goal, a.better), text);

/** Write a paragraph and have the agent draft the whole vision file from it. */
function ParagraphForm({ projectId, onCancel }: { projectId: string; onCancel?: () => void }) {
  const [paragraph, setParagraph] = useState("");
  const draft = useStudioAction(projectId, (c, id, p: string) => c.studio.draftVision(id, p));
  const short = paragraph.trim().length < 20;
  return (
    <div className="space-y-2.5" data-testid="studio-vision-paragraph">
      <p className="text-sm text-muted-foreground">
        Write a paragraph the way you'd explain the product to a new team member: who it's for, what
        it does for them and what good looks like. The agent rewrites the vision file from it,
        keeping what still holds, and puts the draft in the editor for you to check and save.
      </p>
      <Textarea
        aria-label="Product paragraph"
        value={paragraph}
        onChange={(e) => setParagraph(e.target.value)}
        rows={5}
        placeholder="Who the product is for and what it helps them do…"
        className="text-xs leading-relaxed"
      />
      <div className="flex items-center gap-2">
        <Button disabled={short || draft.isPending} onClick={() => draft.mutate(paragraph.trim())}>
          <Sparkles /> Draft with agent
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {short && paragraph.length > 0 && (
          <span className="text-2xs text-muted-foreground">A sentence or two more, please.</span>
        )}
      </div>
    </div>
  );
}

/** Where the agent's draft stands, above the editor. */
function DraftPanel({ projectId, view }: { projectId: string; view: StudioView }) {
  const draft = view.doc.vision.draft;
  const retry = useStudioAction(projectId, (c, id, p: string) => c.studio.draftVision(id, p));
  const again = useStudioCommand(projectId, (c, id) => c.studio.draftVisionFromTalk(id));
  const discard = useStudioCommand(projectId, (c, id) => c.studio.discardVision(id));
  if (!draft) return null;
  if (draft.status === "failed") {
    return (
      <div className="space-y-2" data-testid="studio-vision-failed">
        <p className="text-xs text-status-failed">{draft.error}</p>
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={() => (draft.from === "talk" ? again.mutate() : retry.mutate(draft.paragraph))}
            disabled={retry.isPending || again.isPending}
          >
            Try again
          </Button>
          <Button size="sm" variant="ghost" onClick={() => discard.mutate()}>
            Discard
          </Button>
        </div>
      </div>
    );
  }
  const drafting = draft.status === "drafting";
  return (
    <div
      className="flex items-center gap-2 text-xs"
      data-testid={drafting ? "studio-vision-drafting" : "studio-vision-ready"}
    >
      {drafting ? (
        <Working since={draft.updatedAt}>
          The agent is drafting the vision file from your{" "}
          {draft.from === "talk" ? "brainstorm" : "paragraph"}
        </Working>
      ) : (
        <>
          <Sparkles className="size-3.5 text-status-waiting" />
          The agent's draft is in the editor. Check the changes, then save it, or discard it.
        </>
      )}
      <Button size="sm" variant="ghost" className="ml-auto" onClick={() => discard.mutate()}>
        {drafting ? "Discard" : "Discard draft"}
      </Button>
    </div>
  );
}

/**
 * Product Studio's vision: the project's vision file, the same one the factory works to. Without
 * one the page is a brainstorm (`VisionTalk`) that ends in a draft. The file opens as a document
 * to read (sections, numbered goals, an outline); Edit opens the markdown beside a live preview,
 * and saving writes the file. A draft opens in the editor, where saving it is the approval.
 */
export function VisionPage({ projectId, view }: { projectId: string; view: StudioView }) {
  const { draft, talk, check } = view.doc.vision;
  const visionQuery = useVision(projectId);
  const vision = visionQuery.data;
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [talking, setTalking] = useState(false);
  const [showDoc, setShowDoc] = useState(false);
  // Clearer goals picked while reading open in the editor, unsaved, like a draft.
  const [reworded, setReworded] = useState<{ key: string; contents: string } | null>(null);
  // Once a draft starts, the form has done its job: discarding the draft goes back to the file.
  const drafted = Boolean(draft);
  useEffect(() => {
    if (drafted) setAsking(false);
  }, [drafted]);
  const discard = useStudioCommand(projectId, (c, id) => c.studio.discardVision(id));
  const checkGoals = useStudioAction(projectId, (c, id, contents: string) =>
    c.studio.checkVisionGoals(id, contents),
  );
  const exists = view.vision.exists;
  const showForm = !draft && asking;
  // A ready draft is always shown in the editor, to check and save.
  const edit = editing || draft?.status === "ready";
  const showTalk = !draft && !edit && !showForm && (talking || !exists);
  // What the project is shapes the agent's questions, so it is asked first, once.
  const older = view.doc.sources.some((s) => s.kind === "legacy" || s.kind === "site");
  const start = showTalk && !talk && !view.doc.start && !view.doc.codebase && !older;
  const undo = useStudioCommand(projectId, (c, id) => c.studio.undoVisionSave(id), {
    success: "The vision is back as it was before your last save",
  });
  const done = () => {
    if (draft) discard.mutate();
    setEditing(false);
    setReworded(null);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StudioHeader projectId={projectId} view={view} page="vision" title="Target vision">
        {showTalk && exists && (
          <Button variant="outline" onClick={() => setTalking(false)}>
            <ArrowLeft /> Back to the vision
          </Button>
        )}
        {!draft && !showForm && !edit && !showTalk && (
          <Button variant="outline" onClick={() => setTalking(true)}>
            <MessagesSquare /> {talk ? "Continue the brainstorm" : "Brainstorm"}
          </Button>
        )}
        {!draft && !showForm && !edit && (
          <Button variant="outline" onClick={() => setAsking(true)}>
            <Sparkles /> Draft from a paragraph
          </Button>
        )}
        {!edit && !draft && !showForm && view.doc.vision.previous && (
          <Button
            variant="ghost"
            disabled={undo.isPending}
            title="Put the vision back as it was before your last save here"
            onClick={() => undo.mutate()}
          >
            <Undo2 /> Undo last save
          </Button>
        )}
        {!edit && !draft && !showForm && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil /> {exists ? "Edit" : "Write it yourself"}
          </Button>
        )}
      </StudioHeader>
      <StudioGuide projectId={projectId} view={view} page="vision" />
      {(draft || showForm) && (
        <div className="shrink-0 border-b border-border px-5 py-3">
          {draft ? (
            <DraftPanel projectId={projectId} view={view} />
          ) : (
            <ParagraphForm projectId={projectId} onCancel={() => setAsking(false)} />
          )}
        </div>
      )}
      {edit ? (
        <VisionEditor
          projectId={projectId}
          compact
          local
          proposed={
            draft?.status === "ready"
              ? { key: draft.updatedAt, contents: draft.contents }
              : reworded
          }
          onCancel={done}
          renderNotice={(text, change) => (
            <GoalCheck
              projectId={projectId}
              view={view}
              contents={text}
              onReplace={(goal, better) => change(replaceGoal(text, goal, better))}
              onReplaceAll={(all) => change(replaceAll(text, all))}
            />
          )}
          renderPreview={(text) => <VisionRead contents={text} outline={false} />}
          onSaved={(contents) => {
            done();
            setAsking(false);
            setTalking(false);
            if (check?.status !== "checking" && uncheckedGoals(contents, check).length > 0)
              checkGoals.mutate(contents);
          }}
        />
      ) : showTalk ? (
        start ? (
          <StartQuestion projectId={projectId} view={view} />
        ) : (
          <VisionTalk projectId={projectId} view={view} />
        )
      ) : exists && vision ? (
        <>
          <GoalCheck
            projectId={projectId}
            view={view}
            contents={vision.contents}
            fill={!showDoc}
            onReplace={(goal, better) => {
              setReworded({
                key: `${goal}:${Date.now()}`,
                contents: replaceGoal(vision.contents, goal, better),
              });
              setEditing(true);
            }}
            onReplaceAll={(all) => {
              setReworded({ key: `all:${Date.now()}`, contents: replaceAll(vision.contents, all) });
              setEditing(true);
            }}
          />
          {/* The whole file, folded: the goals above are what the gap analysis works from. */}
          <button
            type="button"
            onClick={() => setShowDoc(!showDoc)}
            aria-expanded={showDoc}
            className="flex shrink-0 items-center gap-2 border-b border-border px-5 py-2 text-left text-xs hover:bg-accent/40"
            data-testid="studio-vision-doc-toggle"
          >
            <ChevronRight
              className={cn(
                "size-3.5 text-muted-foreground transition-transform",
                showDoc && "rotate-90",
              )}
            />
            <span className="font-medium">The vision document</span>
            <span className="text-muted-foreground">
              {visionSections(vision.contents).sections.length} sections ·{" "}
              {vision.contents.length.toLocaleString()} characters
            </span>
            <span className="ml-auto text-2xs text-muted-foreground">
              {showDoc ? "Fold" : "Read it"}
            </span>
          </button>
          {showDoc && <VisionRead contents={vision.contents} />}
        </>
      ) : exists ? (
        // Never a blank page: say it is loading, or why it couldn't, with a way to try again.
        <div
          className="flex items-center gap-2 px-5 py-6 text-xs"
          data-testid="studio-vision-loading"
        >
          {visionQuery.isError ? (
            <>
              <span className="text-status-failed">
                The vision file couldn't be loaded:{" "}
                {visionQuery.error instanceof Error ? visionQuery.error.message : "try again"}.
              </span>
              <Button size="sm" variant="outline" onClick={() => void visionQuery.refetch()}>
                Retry
              </Button>
            </>
          ) : (
            <Working since={view.doc.updatedAt}>Loading the vision file</Working>
          )}
        </div>
      ) : null}
    </div>
  );
}
