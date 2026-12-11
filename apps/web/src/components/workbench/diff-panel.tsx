import type { DiffFile, DiffScope, RestoreFilesRequest, Session } from "@codefactory/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FileDiff,
  RefreshCw,
  RotateCcw,
  Rows2,
  WrapText,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiRequestError, useClient } from "@/lib/api";
import {
  type DiffExpansion,
  drawsLarge,
  freshExpansion,
  isFileOpen,
  setAllOpen,
  setFileOpen,
} from "@/lib/diff-expand";
import { DIFF_LIMITS, visibleFiles } from "@/lib/diff-limits";
import { type CommentAnchor, diffScopeKey, scopeFromKey } from "@/lib/diff-review";
import { relatedSessions } from "@/lib/fork-origin";
import { ageShort } from "@/lib/format";
import { useSession, useSnapshotData } from "@/lib/queries";
import { isNotGitRepo } from "@/lib/session-workspace";
import { cn } from "@/lib/utils";
import type { ReviewComment } from "@/stores/diff-review";
import { useResolvedTheme } from "@/stores/theme";
import { MoreFiles } from "./diff-collapsed";
import { CompareLegend, CompareMenuItems, sessionName } from "./diff-compare";
import { FilePatch } from "./diff-file";
import { OutdatedComments, ReviewBar, useReviewAnchors } from "./diff-review";
import { GitBar, useGitStatus } from "./git-bar";

const noFiles: DiffFile[] = [];
const noComments: CommentAnchor[] = [];
const noSessions: Session[] = [];
const allChanges: DiffScope = { kind: "session" };
function scopeLabel(
  scope: DiffScope,
  turns: { id: string; label: string }[],
  compareWith: Session | undefined,
): string {
  if (scope.kind === "session") return "All changes";
  if (scope.kind === "uncommitted") return "Uncommitted";
  if (scope.kind === "compare") return `vs ${sessionName(compareWith)}`;
  return turns.find((t) => t.id === scope.turnId)?.label ?? "Turn";
}

/**
 * Where "restore" puts files back to: the session baseline, or the state before a turn. None
 * for uncommitted work, nor for a comparison, whose `−` side is another session's code.
 */
function restoreTarget(scope: DiffScope): Omit<RestoreFilesRequest, "paths"> | null {
  if (scope.kind === "session") return { index: 0 };
  if (scope.kind === "turn") return { turnId: scope.turnId };
  return null;
}

/**
 * Session and per-turn diffs from checkpoints, with file restore, and comparisons with related
 * sessions (§9, §12.3).
 */
export function DiffPanel({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const theme = useResolvedTheme();
  const session = useSession(sessionId);
  const sessions = useSnapshotData((s) => s.sessions, noSessions);
  // The session it was forked, handed off or reviewed from, by id: it may be archived and out
  // of the snapshot (§6).
  const source = useSession(session?.forkedFrom?.sessionId);
  const related = useMemo(() => {
    if (!session) return [];
    const all = source && !sessions.includes(source) ? [...sessions, source] : sessions;
    return relatedSessions(session, all);
  }, [session, sessions, source]);
  // The view picked for this session; another session's panel starts at all changes.
  const [picked, setPicked] = useState<{ sessionId: string; scope: DiffScope } | null>(null);
  const scope = picked?.sessionId === sessionId ? picked.scope : allChanges;
  const setScope = useCallback(
    (next: DiffScope) => setPicked({ sessionId, scope: next }),
    [sessionId],
  );
  const comparing = scope.kind === "compare";
  const compareWith = useSession(scope.kind === "compare" ? scope.sessionId : undefined);
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(true);
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["diff", sessionId, scope],
    queryFn: () => client.getDiff(sessionId, scope),
    retry: false,
  });
  // A session running in place in a folder without git has no diff, changes or comparison.
  // Its git status and its diff both answer `not_a_repo`, whichever comes first.
  const notGitRepo = isNotGitRepo(useGitStatus(sessionId).error) || isNotGitRepo(error);
  const restore = useMutation({
    mutationFn: (paths?: string[]) => {
      const target = restoreTarget(scope);
      if (!target) throw new Error("Pick a turn or the whole session to restore");
      return client.restoreFiles(sessionId, { ...target, ...(paths ? { paths } : {}) });
    },
    onSuccess: (r) => {
      const n = r.restored.length + r.deleted.length;
      toast.success(n ? `Restored ${n} file${n === 1 ? "" : "s"}` : "Nothing to restore");
      for (const key of ["diff", "files", "file", "git-status"]) {
        void queryClient.invalidateQueries({ queryKey: [key, sessionId] });
      }
    },
    onError: (e) => toast.error("Restore failed", { description: e.message }),
  });
  const files = data?.files ?? noFiles;
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  // A comparison says why it couldn't run (e.g. the other session has no checkpoints yet).
  const noCheckpoints =
    !comparing && error instanceof ApiRequestError && error.code === "no_checkpoints";
  const failed = error !== null && !noCheckpoints;
  const canRestore = restoreTarget(scope) !== null && files.length > 0;
  const scopeKey = diffScopeKey(scope);
  // Comments go where their lines are in the diff as loaded now, or into the outdated list.
  // Until it's loaded, none are on screen, so the review bar offers a way to every open one.
  const ready = !isLoading && !failed;
  const anchors = useReviewAnchors(sessionId, scopeKey, ready ? files : null);
  // A big diff draws a page of files at a time (`DIFF_LIMITS`), plus every file with comments
  // so Show can reach them; another session or scope starts again at the first page.
  const listKey = `${sessionId} ${scopeKey}`;
  const [page, setPage] = useState<{ key: string; shown: number }>({
    key: listKey,
    shown: DIFF_LIMITS.filesPerPage,
  });
  const shown = page.key === listKey ? page.shown : DIFF_LIMITS.filesPerPage;
  const drawn = useMemo(
    () => visibleFiles(files, shown, (f) => anchors.byPath.has(f.path)),
    [files, shown, anchors],
  );
  // Files start collapsed to a row (`diff-expand.ts`); another session or view starts again.
  const [stored, setExpansion] = useState<DiffExpansion>(() => freshExpansion(listKey));
  const expansion = stored.key === listKey ? stored : freshExpansion(listKey);
  const expand = useCallback(
    (change: (e: DiffExpansion) => DiffExpansion) =>
      setExpansion((prev) => change(prev.key === listKey ? prev : freshExpansion(listKey))),
    [listKey],
  );
  const fileContext = (path: string) => ({
    single: files.length === 1,
    annotated: anchors.byPath.has(path),
  });
  const allOpen =
    files.length > 0 && files.every((f) => isFileOpen(expansion, f.path, fileContext(f.path)));
  const body = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = useState<{ id: string; path: string } | null>(null);
  const show = useCallback(
    (c: ReviewComment) => {
      setScope(scopeFromKey(c.scopeKey));
      setReveal({ id: c.id, path: c.path });
    },
    [setScope],
  );
  // After Show: scroll to the comment once its view has drawn it, and put the caret in it.
  useEffect(() => {
    if (!reveal) return;
    let frame = 0;
    let tries = 0;
    const find = () => {
      const card = body.current?.querySelector<HTMLElement>(`[data-comment-id="${reveal.id}"]`);
      if (!card && ++tries < 300) {
        frame = requestAnimationFrame(find);
        return;
      }
      card?.scrollIntoView({ block: "center" });
      card?.querySelector("textarea")?.focus({ preventScroll: true });
      // It stays open once the reveal is over, even if it had been collapsed.
      expand((e) => setFileOpen(e, reveal.path, true));
      setReveal(null);
    };
    frame = requestAnimationFrame(find);
    return () => cancelAnimationFrame(frame);
  }, [reveal, expand]);

  if (notGitRepo) {
    return (
      <div className="flex h-full flex-col" data-testid="diff-panel">
        <EmptyState icon={<FileDiff />} title="Not a git repository" className="h-full">
          No diff to show: this session runs in{" "}
          <code className="font-mono text-[12px] break-all">{session?.cwd ?? "its folder"}</code>,
          which isn't a git repository, so CodeFactory can't track its changes.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col" data-testid="diff-panel">
      <GitBar sessionId={sessionId} title={session?.title ?? session?.purpose ?? "Update"} />
      <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2 whitespace-nowrap scroll-thin pointer-coarse:h-auto pointer-coarse:min-h-12">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="max-w-64 gap-1 text-xs">
              <span className="truncate">{scopeLabel(scope, data?.turns ?? [], compareWith)}</span>
              <ChevronDown className="size-3 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuItem onSelect={() => setScope({ kind: "session" })}>
              All changes in this session
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setScope({ kind: "uncommitted" })}>
              Uncommitted
            </DropdownMenuItem>
            <CompareMenuItems
              related={related}
              onPick={(id) => setScope({ kind: "compare", sessionId: id })}
            />
            {(data?.turns.length ?? 0) > 0 && <DropdownMenuSeparator />}
            {(data?.turns.length ?? 0) > 0 && (
              <DropdownMenuLabel className="text-2xs">By turn</DropdownMenuLabel>
            )}
            {[...(data?.turns ?? [])].reverse().map((t) => (
              <DropdownMenuItem
                key={t.id}
                onSelect={() => setScope({ kind: "turn", turnId: t.id })}
              >
                <span className="flex-1">{t.label}</span>
                <span className="text-2xs text-muted-foreground">{ageShort(t.at)}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {files.length > 0 && (
          <span className="text-2xs text-muted-foreground tabular-nums">
            {files.length} files · <span className="text-diff-add">+{add}</span>{" "}
            <span className="text-diff-del">−{del}</span>
          </span>
        )}
        <div className="ml-auto flex items-center">
          {files.length > 1 && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              onClick={() => expand((e) => setAllOpen(e, !allOpen))}
              aria-label={allOpen ? "Collapse all files" : "Expand all files"}
              title={allOpen ? "Collapse all" : "Expand all"}
            >
              {allOpen ? <ChevronsDownUp /> : <ChevronsUpDown />}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            onClick={() => {
              void refetch();
              void queryClient.invalidateQueries({ queryKey: ["git-status", sessionId] });
            }}
            aria-label="Refresh diff"
            title="Refresh"
          >
            <RefreshCw className={cn(isFetching && "animate-spin")} />
          </Button>
          {canRestore && (
            <Button
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground"
              disabled={restore.isPending}
              onClick={() => {
                if (window.confirm("Put every file in this diff back to how it was?"))
                  restore.mutate(undefined);
              }}
              title={
                scope.kind === "turn" ? "Undo this turn's file changes" : "Undo all session changes"
              }
            >
              <RotateCcw /> Restore
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn("text-muted-foreground", wrap && "text-foreground")}
            onClick={() => setWrap((v) => !v)}
            aria-label="Toggle wrap"
            title="Wrap lines"
          >
            <WrapText />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            onClick={() => setSplit((v) => !v)}
            aria-label="Toggle split view"
            title={split ? "Unified" : "Split"}
          >
            {split ? <Rows2 /> : <Columns2 />}
          </Button>
        </div>
      </div>
      {scope.kind === "compare" && (
        <CompareLegend sessionId={scope.sessionId} other={compareWith} against={data?.against} />
      )}
      {session && (
        <ReviewBar session={session} scopeKey={scopeKey} diffShown={ready} onShow={show} />
      )}
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        {anchors.outdated.length > 0 && (
          <div className="p-2 pb-0">
            <OutdatedComments sessionId={sessionId} ids={anchors.outdated} />
          </div>
        )}
        {isLoading ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : failed ? (
          <EmptyState
            icon={<FileDiff />}
            title={comparing ? "Couldn't compare" : "Couldn't load the diff"}
            className="h-full"
          >
            {error?.message}
          </EmptyState>
        ) : files.length === 0 ? (
          <EmptyState
            icon={<FileDiff />}
            title={comparing ? `Same code as ${sessionName(compareWith)}` : "No changes yet"}
            className={anchors.outdated.length > 0 ? undefined : "h-full"}
          >
            {comparing
              ? "This session's files match its latest checkpoint."
              : noCheckpoints
                ? "Diffs appear once the session's first checkpoint is written."
                : "Diffs appear here from the session's turn checkpoints."}
          </EmptyState>
        ) : (
          <div className="space-y-2 p-2">
            {drawn.map((f) => (
              <FilePatch
                open={reveal?.path === f.path || isFileOpen(expansion, f.path, fileContext(f.path))}
                drawLarge={
                  reveal?.path === f.path || drawsLarge(expansion, f.path, fileContext(f.path))
                }
                onToggle={(open) => expand((e) => setFileOpen(e, f.path, open))}
                key={f.path}
                scrollRef={body}
                sessionId={sessionId}
                scopeKey={scopeKey}
                file={f}
                annotations={anchors.byPath.get(f.path) ?? noComments}
                ranges={anchors.ranges}
                options={{ theme, split, wrap }}
                commentable={!comparing}
                onRestore={canRestore ? () => restore.mutate([f.path]) : undefined}
              />
            ))}
            {drawn.length < files.length && (
              <MoreFiles
                drawn={drawn.length}
                total={files.length}
                onMore={() => setPage({ key: listKey, shown: shown + DIFF_LIMITS.filesPerPage })}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
