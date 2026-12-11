import type { DiffFile } from "@codefactory/contracts";
import type { SelectedLineRange } from "@pierre/diffs";
import { PatchDiff } from "@pierre/diffs/react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { type RefObject, useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { isLargePatch } from "@/lib/diff-limits";
import { type CommentAnchor, captureRange, type ReviewRange } from "@/lib/diff-review";
import { sessionComments, useDiffReviewStore } from "@/stores/diff-review";
import { CollapsedFile, FileRow } from "./diff-collapsed";
import { DiffLinePicker } from "./diff-line-picker";
import { LineComments, useCommentButtonLabels } from "./diff-review";
import { LazyInView } from "./lazy-in-view";

/** A file card's buttons show on hover or focus, and always on touch screens. */
const hoverReveal = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100";
/**
 * Their labels show on cards wide enough to keep ~200px for the file name beside them and the
 * counts (32rem); narrower ones, phones and the default-width side panel, get icon buttons that
 * keep their accessible names and tooltips.
 */
const cardLabel = "hidden @lg/file:inline";

/** About how tall a file's diff draws (changed lines plus context), capped: a placeholder's height. */
function estimatedDiffHeight(file: DiffFile): number {
  return Math.min(1200, 40 + (file.additions + file.deletions + 6) * 20);
}

/**
 * One file of the Changes tab: a row while collapsed, its diff once expanded, with comments,
 * line picking and restore.
 */
export function FilePatch({
  sessionId,
  scopeKey,
  file,
  annotations,
  ranges,
  options,
  commentable,
  onRestore,
  scrollRef,
  open,
  drawLarge,
  onToggle,
}: {
  sessionId: string;
  scopeKey: string;
  /** The panel's scroll area: a file renders once it is near the visible part of it. */
  scrollRef: RefObject<HTMLElement | null>;
  file: DiffFile;
  /** This file's lines with comments under them (`useReviewAnchors`). */
  annotations: CommentAnchor[];
  /** Where each placed comment's lines are now, by comment id. */
  ranges: ReadonlyMap<string, ReviewRange>;
  options: { theme: "dark" | "light"; split: boolean; wrap: boolean };
  /** Whether lines can be picked and commented on (not in a comparison). */
  commentable: boolean;
  onRestore?: () => void;
  /** Expanded to its diff, or collapsed to a row (`isFileOpen`). */
  open: boolean;
  /** An expanded large file is drawn, not held behind Show diff (`drawsLarge`). */
  drawLarge: boolean;
  /** Expand or collapse this file by itself. */
  onToggle: (open: boolean) => void;
}) {
  const card = useCommentButtonLabels();
  // Lines picked with the line numbers; otherwise the open comment's lines stay highlighted.
  const [picked, setPicked] = useState<SelectedLineRange | null>(null);
  // Its id is watched, not its text, so typing doesn't re-render the diff.
  const editingId = useDiffReviewStore(
    (s) =>
      sessionComments(s, sessionId).findLast(
        (c) => c.path === file.path && c.scopeKey === scopeKey && c.draft !== undefined,
      )?.id,
  );
  const editingRange = editingId ? ranges.get(editingId) : undefined;
  const onComment = useCallback(
    (selected: SelectedLineRange) => {
      const { range, quote } = captureRange(file.patch, selected);
      useDiffReviewStore.getState().start(sessionId, { path: file.path, scopeKey, range, quote });
      // The view reports the selection again right after this call; let it go.
      queueMicrotask(() => setPicked(null));
    },
    [sessionId, scopeKey, file.path, file.patch],
  );
  // A very large file waits to be asked for, unless it was opened by itself or a comment needs
  // it drawn (`isLargePatch`).
  const held = isLargePatch(file) && !drawLarge;
  const drawn = open && !file.binary && !held;
  // In the file's header, laid out with its name and counts rather than over them.
  const pickLines = commentable && drawn;
  const collapse = (
    <Button
      variant="ghost"
      size="icon-xs"
      onClick={() => onToggle(false)}
      aria-expanded
      aria-label={`Collapse ${file.path}`}
      title="Collapse"
    >
      <ChevronDown />
    </Button>
  );
  const actions =
    pickLines || onRestore || drawn ? (
      <div className="flex items-center gap-1">
        {pickLines && (
          <DiffLinePicker
            path={file.path}
            patch={file.patch}
            onComment={onComment}
            onPreview={setPicked}
            className={hoverReveal}
            labelClassName={cardLabel}
          />
        )}
        {onRestore && (
          <Button
            variant="secondary"
            size="xs"
            className={hoverReveal}
            onClick={onRestore}
            aria-label={`Restore ${file.path}`}
            title={`Restore ${file.path}`}
          >
            <RotateCcw />
            <span className={cardLabel}>Restore file</span>
          </Button>
        )}
        {drawn && collapse}
      </div>
    ) : null;
  return (
    <div
      // The diff view puts the header's own metadata slot after the counts; the buttons go
      // before them, so the counts keep their place at the end whether the buttons show or not.
      className="group @container/file overflow-hidden rounded-lg border border-border [&_[slot=header-metadata]]:order-first"
      data-file={file.path}
      ref={card}
    >
      {file.binary ? (
        <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
            {file.path} · binary file changed
          </span>
          {actions}
        </div>
      ) : !open ? (
        <FileRow file={file} actions={actions} onOpen={() => onToggle(true)} />
      ) : held ? (
        <CollapsedFile file={file} actions={actions} onOpen={() => onToggle(true)} />
      ) : (
        <LazyInView
          scrollRef={scrollRef}
          placeholder={
            <div
              className="flex items-center gap-2 px-3 font-mono text-xs text-muted-foreground"
              style={{ height: estimatedDiffHeight(file) }}
            >
              <span className="min-w-0 flex-1 truncate">{file.path}</span>
              <span className="text-diff-add">+{file.additions}</span>
              <span className="text-diff-del">−{file.deletions}</span>
            </div>
          }
        >
          <PatchDiff
            patch={file.patch}
            options={{
              theme: { dark: "pierre-dark", light: "pierre-light" },
              themeType: options.theme,
              diffStyle: options.split ? "split" : "unified",
              overflow: options.wrap ? "wrap" : "scroll",
              stickyHeader: true,
              // A "+" by the hovered line (or the picked lines) starts a comment; drag it for a range.
              // It needs a pointer: `DiffLinePicker` above is the keyboard way in.
              enableGutterUtility: commentable,
              enableLineSelection: commentable,
              ...(commentable
                ? { onGutterUtilityClick: onComment, onLineSelected: setPicked }
                : {}),
            }}
            selectedLines={picked ?? editingRange ?? null}
            lineAnnotations={annotations}
            renderAnnotation={(a) => <LineComments sessionId={sessionId} ids={a.metadata} />}
            renderHeaderMetadata={() => actions}
          />
        </LazyInView>
      )}
    </div>
  );
}
