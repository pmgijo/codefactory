import { contextFreshness } from "@codefactory/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, BookOpen, FlaskConical, Globe, Plus, ScanSearch } from "lucide-react";
import { EmptyState } from "@/components/common/bits";
import { ContextBriefTester } from "@/components/context/brief-tester";
import { ContextDocEditor } from "@/components/context/doc-editor";
import { ContextDocList } from "@/components/context/doc-list";
import { ContextDraftList } from "@/components/context/draft-list";
import { ContextDraftReview } from "@/components/context/draft-review";
import { ImportStrip } from "@/components/context/import-strip";
import { ProjectFrame } from "@/components/project/project-frame";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useContextDrafts, useContextLibrary } from "@/lib/context";
import { useProject } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * A project's context library (§12.7): the reference documents agents work to, by folder, with
 * an editor for each and "Try a brief" to see what a piece of work would be sent. Documents an
 * import proposed are listed above the library to review; they are not part of it until approved.
 */
export function ContextPage({
  projectId,
  slug,
  draftSlug = null,
}: {
  projectId: string;
  /** The library document that is open. */
  slug: string | null;
  /** The draft under review; it wins over `slug`. */
  draftSlug?: string | null;
}) {
  const project = useProject(projectId);
  const navigate = useNavigate();
  const { data, error } = useContextLibrary(projectId);
  const draftList = useContextDrafts(projectId);
  const go = (search: { doc?: string; draft?: string }) =>
    void navigate({
      to: "/projects/$projectId/context",
      params: { projectId },
      search,
      replace: true,
    });
  const open = (next: string | null) => go(next ? { doc: next } : {});
  if (!project) return null;
  const docs = data?.docs ?? [];
  const drafts = draftList.data?.drafts ?? [];
  const overdue = docs.filter((d) => contextFreshness(d.meta, new Date()) === "overdue").length;
  const dir = data?.dir ?? ".codefactory/context";
  const reviewing = draftSlug && drafts.some((d) => d.slug === draftSlug) ? draftSlug : null;
  const selected = !reviewing && slug && docs.some((d) => d.slug === slug) ? slug : null;
  const add = (
    <>
      <Button size="sm" variant="outline" asChild>
        <Link to="/projects/$projectId/context/import" params={{ projectId }}>
          <Globe /> Import from site
        </Link>
      </Button>
      <Button size="sm" asChild>
        <Link to="/projects/$projectId/context/add" params={{ projectId }}>
          <Plus /> Add document
        </Link>
      </Button>
    </>
  );

  return (
    <ProjectFrame
      projectId={projectId}
      section="context"
      actions={
        <>
          {data && (
            <span className="hidden items-center gap-2 text-2xs text-muted-foreground lg:flex">
              {docs.length} {docs.length === 1 ? "document" : "documents"}
              {drafts.length > 0 && (
                <span className="text-status-waiting" data-testid="context-to-review">
                  · {drafts.length} to review
                </span>
              )}
              {overdue > 0 && (
                <span className="text-status-waiting" data-testid="context-overdue">
                  · {overdue} due for review
                </span>
              )}
            </span>
          )}
          {add}
        </>
      }
    >
      <ImportStrip projectId={projectId} />
      {data && data.errors.length > 0 && (
        <details
          className="border-b border-status-waiting/25 bg-status-waiting/[0.06] px-5 py-2 text-2xs"
          data-testid="context-errors"
        >
          <summary className="flex cursor-pointer items-center gap-2">
            <AlertTriangle className="size-3.5 text-status-waiting" />
            {data.errors.length} {data.errors.length === 1 ? "file" : "files"} in {dir} can't be
            used and {data.errors.length === 1 ? "is" : "are"} not sent to agents
          </summary>
          <ul className="mt-1.5 space-y-0.5 pl-5">
            {data.errors.map((e) => (
              <li key={e.path}>
                <code className="font-mono">{e.path}</code>: {e.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error ? (
        <div className="p-8 text-sm text-muted-foreground">{error.message}</div>
      ) : !data ? (
        <Skeleton className="m-6 h-64 rounded-xl" />
      ) : docs.length === 0 && drafts.length === 0 ? (
        <EmptyState
          className="flex-1"
          icon={<BookOpen />}
          title="No context documents yet"
          action={<div className="flex gap-2">{add}</div>}
        >
          Add the policies, architecture notes and domain rules your agents should work to, or
          import them from a website and approve what the agent proposes. Each is a Markdown file in{" "}
          <code className="font-mono">{dir}</code>; agents get the ones that match their work and
          read the rest on demand.
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-72 shrink-0 flex-col border-r border-border">
            <button
              type="button"
              onClick={() => open(null)}
              aria-current={selected === null && reviewing === null}
              className={cn(
                "flex items-center gap-2 border-b border-border px-4 py-2 text-left text-[13px] text-muted-foreground hover:text-foreground",
                selected === null && reviewing === null && "bg-accent text-foreground",
              )}
            >
              <FlaskConical className="size-3.5" /> Try a brief
            </button>
            <Link
              to="/projects/$projectId/ground-truth"
              params={{ projectId }}
              className="flex items-center gap-2 border-b border-border px-4 py-2 text-[13px] text-muted-foreground hover:text-foreground"
              data-testid="context-ground-truth"
            >
              <ScanSearch className="size-3.5" /> Ground truth
            </Link>
            <ContextDraftList
              drafts={drafts}
              selected={reviewing}
              onSelect={(draft) => go({ draft })}
            />
            <ContextDocList docs={docs} selected={selected} onSelect={open} />
          </aside>
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto scroll-thin">
            {reviewing ? (
              <ContextDraftReview
                key={reviewing}
                projectId={projectId}
                slug={reviewing}
                dir={draftList.data?.dir ?? ".codefactory/context-drafts"}
                libraryDir={dir}
                onDone={open}
              />
            ) : selected ? (
              <ContextDocEditor
                key={selected}
                projectId={projectId}
                slug={selected}
                dir={dir}
                onDeleted={() => open(null)}
              />
            ) : (
              <ContextBriefTester projectId={projectId} onOpen={open} />
            )}
          </div>
        </div>
      )}
    </ProjectFrame>
  );
}
