import { type ParsedVision, parseVision } from "@codefactory/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileWarning, ShieldAlert } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { SectionLabel } from "@/components/common/bits";
import { SaveDiffDialog } from "@/components/editor/save-diff-dialog";
import { CodeEditor } from "@/components/on-demand";
import { ResizeHandle } from "@/components/shell/resize-handle";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useClient } from "@/lib/api";
import { factoryKeys, useVision } from "@/lib/factory";
import { useProject } from "@/lib/queries";
import { studioKeys } from "@/lib/studio";
import { cn } from "@/lib/utils";

/** Where the vision editor keeps its preview's width, per browser. */
const PREVIEW_WIDTH_KEY = "codefactory.vision.previewWidth";

const SECTIONS: { key: keyof Omit<ParsedVision, "protectedAreas">; label: string }[] = [
  { key: "goals", label: "Goals" },
  { key: "users", label: "Target users" },
  { key: "principles", label: "Principles" },
  { key: "outOfScope", label: "Out of scope" },
  { key: "qualityBar", label: "Quality bar" },
];

/** What the server will read from the draft: sections and the protected areas. */
function VisionPreview({
  parsed,
  extraPaths,
  compact,
}: {
  parsed: ParsedVision;
  extraPaths: string[];
  compact: boolean;
}) {
  const { globs, topics } = parsed.protectedAreas;
  const small = compact ? "text-2xs" : "text-3xs";
  const label = compact ? "text-xs tracking-normal text-foreground normal-case" : undefined;
  return (
    <div className="space-y-5" data-testid="vision-preview">
      <div>
        <SectionLabel className={cn("mb-2", label)}>Sections</SectionLabel>
        <div className={cn("space-y-1", compact ? "text-xs" : "text-[13px]")}>
          {SECTIONS.map((s) => {
            const n = parsed[s.key].length;
            return (
              <div key={s.key} className="flex items-center gap-2">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    n ? "bg-status-done" : "bg-status-waiting",
                  )}
                />
                <span className={n ? "" : "text-muted-foreground"}>{s.label}</span>
                <span className={cn("ml-auto text-muted-foreground tabular-nums", small)}>
                  {n || "empty"}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div>
        <SectionLabel className={cn("mb-2 flex items-center gap-1.5", label)}>
          <ShieldAlert className="size-3.5" /> Protected areas
        </SectionLabel>
        <p className="mb-2 text-2xs text-muted-foreground">
          Changes that touch these are never merged by the factory; they come to the Inbox.
        </p>
        <div className="flex flex-wrap gap-1" data-testid="protected-globs">
          {globs.map((g) => (
            <code
              key={g}
              className={cn(
                "rounded bg-muted px-1.5 py-0.5 font-mono",
                small,
                compact && "max-w-full wrap-break-word",
              )}
            >
              {/* A long path breaks at its last folder, not in the middle of a name. */}
              {g.slice(0, g.lastIndexOf("/") + 1)}
              <wbr />
              {g.slice(g.lastIndexOf("/") + 1)}
            </code>
          ))}
          {globs.length === 0 && <span className="text-2xs text-status-waiting">No paths</span>}
        </div>
        {topics.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1" data-testid="protected-topics">
            {topics.map((t) => (
              <span
                key={t}
                className={cn(
                  "rounded-full border border-status-waiting/30 bg-status-waiting/8 px-2 py-0.5 text-status-waiting",
                  small,
                )}
              >
                {t}
              </span>
            ))}
          </div>
        )}
        {topics.length > 0 && (
          <p className={cn("mt-1.5 text-muted-foreground", small)}>
            Topics are also searched for in PR titles and descriptions.
          </p>
        )}
        {extraPaths.length > 0 && (
          <p className={cn("mt-2 text-muted-foreground", small)}>
            Plus from the limits: <span className="font-mono">{extraPaths.join(", ")}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The vision file's editor (§10.1): the Markdown, what the server will read from it, and Save,
 * which shows the change first. Used by the Vision tab and by Product Studio's vision page;
 * `proposed` puts a draft in the editor (unsaved) whenever its `key` changes, and `onSaved`
 * runs after a save.
 */
export function VisionEditor({
  projectId,
  proposed,
  onSaved,
  compact = false,
  local = false,
  onCancel,
  renderPreview,
  renderNotice,
}: {
  projectId: string;
  /** A Cancel button beside Save, which asks first when there are unsaved changes. */
  onCancel?: () => void;
  /** Product Studio: a live preview of the draft in place of the parsed sections. */
  renderPreview?: (draft: string) => ReactNode;
  /** Product Studio: a panel over the editor that can change what is in it (unsaved). */
  renderNotice?: (draft: string, change: (next: string) => void) => ReactNode;
  /** Product Studio: its page already says what the vision is for, and its text is a size down. */
  compact?: boolean;
  proposed?: { key: string; contents: string } | null;
  onSaved?: (contents: string) => void;
  /** Product Studio: save on this computer only, never as a pull request. */
  local?: boolean;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const project = useProject(projectId);
  const { data } = useVision(projectId);
  const [draft, setDraft] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  // CodeMirror keeps LF line endings; compare and edit the file in that form.
  const saved = data?.contents.replace(/\r\n/g, "\n");
  const proposedKey = proposed?.key;
  const proposedContents = proposed?.contents;
  // A proposed draft wins over the file, also when the file loads after it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new key puts its draft in again
  useEffect(
    () => setDraft(proposedContents ?? saved ?? null),
    [saved, proposedKey, proposedContents],
  );
  const parsed = useMemo(() => parseVision(draft ?? ""), [draft]);
  // The live preview's width, dragged on the splitter and kept per browser; null splits evenly.
  const split = useRef<HTMLDivElement>(null);
  const [previewWidth, setPreviewWidth] = useState<number | null>(() => {
    const kept = Number(localStorage.getItem(PREVIEW_WIDTH_KEY));
    return Number.isFinite(kept) && kept > 0 ? kept : null;
  });
  const resizePreview = (next: number) => {
    const total = split.current?.clientWidth ?? 1200;
    const width = Math.round(Math.min(Math.max(next, 280), Math.max(280, total - 320)));
    setPreviewWidth(width);
    localStorage.setItem(PREVIEW_WIDTH_KEY, String(width));
  };
  const save = useMutation({
    mutationFn: async () => {
      if (!local) return client.factory.saveVision(projectId, draft ?? "");
      const view = await client.studio.saveVision(projectId, draft ?? "");
      queryClient.setQueryData(studioKeys.view(projectId), view);
      return { ...(await client.factory.vision(projectId)), pr: null, shareError: null };
    },
    onSuccess: (res) => {
      setReview(false);
      queryClient.setQueryData(factoryKeys.vision(projectId), res);
      void queryClient.invalidateQueries({ queryKey: ["factory", "status", projectId] });
      if (res.shareError)
        toast.warning("Vision saved on this computer only", {
          description: `No pull request was opened: ${res.shareError}`,
        });
      else
        toast.success("Vision saved", {
          description: res.pr ? `Pull request #${res.pr.number} commits it` : res.path,
          ...(res.pr
            ? { action: { label: "Open", onClick: () => window.open(res.pr?.url, "_blank") } }
            : {}),
        });
      onSaved?.(res.contents);
    },
    onError: (e) => toast.error("Couldn't save the vision", { description: e.message }),
  });
  const exists = data?.exists ?? false;
  const dirty = draft !== null && (draft !== saved || !exists);

  return (
    <>
      {data && !exists && (
        <div className="flex items-center gap-2 border-b border-status-waiting/25 bg-status-waiting/[0.06] px-5 py-2 text-2xs">
          <FileWarning className="size-3.5 text-status-waiting" />
          {proposed
            ? `This draft isn't saved yet. Check it, then create ${data.path}.`
            : `No vision file yet. This is the template; edit it and save to create ${data.path}.`}
        </div>
      )}
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-1.5">
        <span className="text-2xs text-muted-foreground">
          {dirty ? "Unsaved changes" : "No changes"}
        </span>
        <code className="hidden font-mono text-2xs text-muted-foreground lg:block">
          {data?.path ?? project?.visionPath}
        </code>
        {onCancel && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => {
              if (!dirty || window.confirm("Discard your unsaved changes to the vision?"))
                onCancel();
            }}
          >
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          className={onCancel ? undefined : "ml-auto"}
          disabled={!dirty}
          onClick={() => setReview(true)}
          data-testid="vision-save"
        >
          {exists ? "Save" : "Create vision file"}
        </Button>
      </div>
      {draft !== null && renderNotice?.(draft, setDraft)}
      <div ref={split} className="flex min-h-0 flex-1">
        <div
          className={cn("min-w-0 flex-1", !renderPreview && "border-r border-border")}
          data-testid="vision-editor"
        >
          {draft === null ? (
            <div className="space-y-2 p-6">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-40" />
            </div>
          ) : (
            <CodeEditor
              docKey={`vision-${projectId}-${exists}-${proposedKey ?? ""}`}
              value={draft}
              onChange={setDraft}
              onSave={() => dirty && setReview(true)}
            />
          )}
        </div>
        {renderPreview ? (
          <>
            <ResizeHandle
              value={previewWidth ?? (split.current?.clientWidth ?? 1200) / 2}
              direction={-1}
              onResize={resizePreview}
              onReset={() => {
                setPreviewWidth(null);
                localStorage.removeItem(PREVIEW_WIDTH_KEY);
              }}
              label="Resize the editor and preview"
            />
            <aside
              className={cn("hidden min-w-0 overflow-hidden lg:flex", !previewWidth && "flex-1")}
              style={previewWidth ? { width: previewWidth, flex: "none" } : undefined}
              data-testid="vision-live-preview"
            >
              {renderPreview(draft ?? "")}
            </aside>
          </>
        ) : (
          <aside className="hidden w-80 shrink-0 overflow-y-auto p-5 scroll-thin lg:block">
            {!compact && (
              <p className="mb-5 text-[13px] text-muted-foreground">
                The Assistant scores every candidate against this file, the reviewer checks changes
                against it, and Product Studio's scans rank gaps by its goals. Keep it short and
                concrete.
              </p>
            )}
            <VisionPreview
              compact={compact}
              parsed={parsed}
              extraPaths={project?.factoryLimits.protectedPaths ?? []}
            />
          </aside>
        )}
      </div>
      <SaveDiffDialog
        open={review}
        onOpenChange={setReview}
        path={data?.path ?? "VISION.md"}
        before={exists ? (data?.contents ?? "") : ""}
        after={draft ?? ""}
        onConfirm={() => save.mutate()}
        saving={save.isPending}
        notice={
          project?.kind === "github"
            ? "Saving also opens a pull request on GitHub with this file, so agents get it once you merge it."
            : undefined
        }
        confirmLabel={project?.kind === "github" ? "Save and open pull request" : undefined}
      />
    </>
  );
}
