import type { DiffFile } from "@codefactory/contracts";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** A file whose diff is too big to draw up front (`isLargePatch`): its name, counts and a way in. */
export function CollapsedFile({
  file,
  actions,
  onOpen,
}: {
  file: DiffFile;
  actions: ReactNode;
  onOpen: () => void;
}) {
  const lines = file.additions + file.deletions;
  return (
    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
        {file.path} · <span className="text-diff-add">+{file.additions}</span>{" "}
        <span className="text-diff-del">−{file.deletions}</span> · large diff hidden
      </span>
      {actions}
      <Button
        variant="secondary"
        size="xs"
        onClick={onOpen}
        title={`Draw all ${lines.toLocaleString()} changed lines; this can take a while`}
      >
        Show diff
      </Button>
    </div>
  );
}

/** Below a page of a big diff: how many files are drawn, and a button for the next page. */
export function MoreFiles({
  drawn,
  total,
  onMore,
}: {
  drawn: number;
  total: number;
  onMore: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
      <span>
        Showing {drawn.toLocaleString()} of {total.toLocaleString()} changed files
      </span>
      <Button variant="secondary" size="xs" onClick={onMore}>
        Show more files
      </Button>
    </div>
  );
}

const changeLabel: Record<DiffFile["change"], string | null> = {
  add: "added",
  delete: "deleted",
  rename: "renamed",
  modify: null,
};

/**
 * A collapsed file in the Changes tab: a chevron, its folder and name, what kind of change it
 * is and its counts, as one button that expands it. `actions` (restore) sit beside it.
 */
export function FileRow({
  file,
  actions,
  onOpen,
}: {
  file: DiffFile;
  actions: ReactNode;
  onOpen: () => void;
}) {
  const slash = file.path.lastIndexOf("/");
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : "";
  const name = file.path.slice(slash + 1);
  const label = changeLabel[file.change];
  return (
    <div className="flex items-center gap-2 pr-1.5">
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={false}
        aria-label={`Show the diff of ${file.path}`}
        title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2 text-left font-mono text-xs outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">{dir}</span>
          <span className="text-foreground">{name}</span>
        </span>
        {label && <span className="shrink-0 text-2xs text-muted-foreground">{label}</span>}
        <span className="shrink-0 tabular-nums">
          <span className="text-diff-add">+{file.additions}</span>{" "}
          <span className="text-diff-del">−{file.deletions}</span>
        </span>
      </button>
      {actions}
    </div>
  );
}
