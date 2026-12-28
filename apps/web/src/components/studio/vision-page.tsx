import type { StudioView } from "@codefactory/contracts";
import { Loader2, Pencil, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { VisionEditor } from "@/components/factory/vision-editor";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useVision } from "@/lib/factory";
import { useStudioAction, useStudioCommand } from "@/lib/studio";
import { StudioGuide } from "./studio-guide";
import { StudioHeader } from "./studio-header";
import { VisionRead } from "./vision-read";

/** Write a paragraph and have the agent draft the whole vision file from it. */
function ParagraphForm({ projectId, onCancel }: { projectId: string; onCancel?: () => void }) {
  const [paragraph, setParagraph] = useState("");
  const draft = useStudioAction(projectId, (c, id, p: string) => c.studio.draftVision(id, p));
  const short = paragraph.trim().length < 20;
  return (
    <div className="space-y-2.5" data-testid="studio-vision-paragraph">
      <p className="text-xs leading-relaxed text-muted-foreground">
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
  const discard = useStudioCommand(projectId, (c, id) => c.studio.discardVision(id));
  if (!draft) return null;
  if (draft.status === "failed") {
    return (
      <div className="space-y-2" data-testid="studio-vision-failed">
        <p className="text-xs text-status-failed">{draft.error}</p>
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={() => retry.mutate(draft.paragraph)}
            disabled={retry.isPending}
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
        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
      ) : (
        <Sparkles className="size-3.5 text-status-waiting" />
      )}
      {drafting
        ? "The agent is drafting the vision file from your paragraph."
        : "The agent's draft is in the editor. Check the changes, then save it, or discard it."}
      <Button size="sm" variant="ghost" className="ml-auto" onClick={() => discard.mutate()}>
        {drafting ? "Discard" : "Discard draft"}
      </Button>
    </div>
  );
}

/**
 * Product Studio's vision: the project's vision file, the same one the factory works to. It opens
 * as a document to read (sections, numbered goals, an outline); Edit opens the markdown beside a
 * live preview, and saving writes the file. A draft from a paragraph opens in the editor, where
 * saving it is the approval.
 */
export function VisionPage({ projectId, view }: { projectId: string; view: StudioView }) {
  const draft = view.doc.vision.draft;
  const { data: vision } = useVision(projectId);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  // Once a draft starts, the form has done its job: discarding the draft goes back to the file.
  const drafted = Boolean(draft);
  useEffect(() => {
    if (drafted) setAsking(false);
  }, [drafted]);
  const discard = useStudioCommand(projectId, (c, id) => c.studio.discardVision(id));
  const exists = view.vision.exists;
  const showForm = !draft && asking;
  // A ready draft is always shown in the editor, to check and save.
  const edit = editing || draft?.status === "ready";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <StudioHeader title="Product vision">
        {!draft && !showForm && (
          <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
            <Sparkles /> Draft from a paragraph
          </Button>
        )}
        {exists && !edit && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil /> Edit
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
          proposed={
            draft?.status === "ready" ? { key: draft.updatedAt, contents: draft.contents } : null
          }
          onCancel={() => {
            if (draft) discard.mutate();
            setEditing(false);
          }}
          renderPreview={(text) => <VisionRead contents={text} outline={false} />}
          onSaved={() => {
            if (draft) discard.mutate();
            setAsking(false);
            setEditing(false);
          }}
        />
      ) : !exists ? (
        !showForm &&
        !draft && (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
            <h3 className="text-sm font-medium">No vision yet</h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              The vision says where the product is going: its goals, users and quality bar.
              Synthesize compares it with the current state to find what is still to build.
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setEditing(true)}>
                <Pencil /> Write vision
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
                <Sparkles /> Draft from a paragraph
              </Button>
            </div>
          </div>
        )
      ) : vision ? (
        <VisionRead contents={vision.contents} />
      ) : null}
    </div>
  );
}
